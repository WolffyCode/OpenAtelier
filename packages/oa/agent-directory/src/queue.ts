/** Pending deliveries belong to the Host even with no window attached. */
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type { ConversationFrame, MessageId, PromptBlock, QueueChange, SessionRef, SessionState } from '@openatelier/agent-contracts/public'
import type { IndexStore, Snapshot } from './index-store.ts'
import type { Operations } from './operations.ts'
import { failure } from './failures.ts'

type Queue = Snapshot['queues'][number]
type Resolve = Parameters<Operations['send']>[3]
type Watch = (ref: SessionRef, signal: AbortSignal) => AsyncIterable<ConversationFrame>

function receipt(state: Snapshot, queue: Queue, id: MessageId) {
  return state.sends.find(row => row.id === queue.id && row.messageId === id)
}

function locked(state: Snapshot, queue: Queue, id: MessageId) {
  const record = receipt(state, queue, id)
  return record !== undefined && record.status !== 'failed'
}

/** Serial mutations check the version again where the snapshot is committed. */
export class Queues {
  private readonly observers = new Map<OaSessionId, AbortController>()
  private readonly idle = new Set<OaSessionId>()
  private readonly dispatching = new Set<OaSessionId>()
  private readonly stop: () => void

  constructor(private readonly store: IndexStore, private readonly operations: Operations,
    private readonly watch: Watch, private readonly select: (ref: SessionRef) => ReturnType<Resolve>) {
    this.stop = store.subscribe(() => this.refresh())
  }

  close() {
    this.stop()
    for (const controller of this.observers.values()) controller.abort()
  }

  refresh() {
    for (const queue of this.store.state.queues) {
      const { id } = queue
      const active = this.observers.get(id)
      if (!queue.items.length) {
        active?.abort()
        this.observers.delete(id)
        this.idle.delete(id)
        continue
      }
      if (active) continue
      const ref = { id, hostId: this.store.state.hostId }
      const controller = new AbortController()
      this.observers.set(id, controller)
      const finish = () => {
        if (this.observers.get(id) !== controller) return
        this.observers.delete(id)
        this.idle.delete(id)
      }
      void this.observe(ref, controller.signal).then(finish, finish)
    }
  }

  private async observe(ref: SessionRef, signal: AbortSignal) {
    const { id } = ref
    let running = false
    for await (const frame of this.watch(ref, signal)) {
      if (signal.aborted) return
      const page = frame.kind === 'baseline' ? frame.page : undefined
      const state = frame.kind === 'state' ? frame.state : page?.state
      const rows = frame.kind === 'upsert' ? [frame.row] : page?.rows ?? []
      for (const { item } of rows) {
        if (item.kind === 'update' && item.update.sessionUpdate === 'user_message_chunk') {
          await this.operations.confirm(id, item.update.messageId, 'accepted')
        }
      }
      if (state?.turn === undefined) continue
      if (state.turn !== null) {
        running = true
        this.idle.delete(id)
        continue
      }
      if (!running && !page && this.idle.has(id)) continue
      const queue = this.get(id)
      const head = queue?.items[0]
      if (!queue || !head) continue
      const prior = receipt(this.store.state, queue, head.messageId)
      if (prior?.status === 'accepted' && (running || page)) {
        await this.complete(id, head.messageId)
      }
      running = false
      this.idle.add(id)
      this.wake(ref)
    }
  }

  private get(id: OaSessionId) { return this.store.state.queues.find(queue => queue.id === id) }

  wake(ref: SessionRef) {
    const { id } = ref
    if (!this.idle.has(id) || this.dispatching.has(id)) return
    const queue = this.get(id)
    const head = queue?.items[0]
    if (!queue || !head || queue.paused || receipt(this.store.state, queue, head.messageId)) return
    this.dispatching.add(id)
    const signal = this.observers.get(id)?.signal
    if (!signal) { this.dispatching.delete(id); return }
    void this.operations.admit(signal, () => this.dispatch(ref, queue, head, false)).then(
      () => { this.dispatching.delete(id) },
      () => {
        this.dispatching.delete(id)
        if (queue.revision !== this.get(id)?.revision) this.wake(ref)
      },
    )
  }

  private async dispatch(ref: SessionRef, queue: Queue, item: Queue['items'][number], steer: boolean) {
    let prompt: PromptBlock[]
    try {
      prompt = await Promise.all(item.blocks.map(block => this.store.restore(block)))
    } catch (error) {
      await this.pause(ref.id, queue.revision)
      throw failure('storage', error)
    }
    const result = await this.operations.send(ref, {
      operationId: item.operationId, prompt, ...steer ? { whenBusy: 'steer' as const } : {},
    }, prompt, () => {
      if (!steer && !this.idle.has(ref.id)) throw failure('busy')
      return this.select(ref)
    }, { revision: queue.revision, messageId: item.messageId, digest: item.digest })
    if (result.status === 'unknown') throw failure('unknown-result')
    if (steer) await this.complete(ref.id, item.messageId)
  }

  private async complete(id: OaSessionId, messageId: MessageId) {
    await this.store.update((state) => {
      const queue = state.queues.find(q => q.id === id)
      if (!queue || receipt(state, queue, messageId)?.status !== 'accepted') return
      queue.items = queue.items.filter(item => item.messageId !== messageId)
      queue.revision++
    })
  }

  async pause(id: OaSessionId, revision: number | undefined) {
    await this.store.update((state) => {
      const queue = state.queues.find(q => q.id === id)
      if (!queue?.items.length) return
      if (queue.revision !== revision) throw failure('stale')
      queue.paused = true
      queue.revision++
    })
  }

  async change(ref: SessionRef, change: QueueChange) {
    const { id } = ref
    const { revision, messageId, kind, to } = change
    const current = this.get(id)
    const item = current?.items.find(entry => entry.messageId === messageId)
    if (!current || !item || current.revision !== revision || locked(this.store.state, current, messageId)) throw failure('stale')
    if (kind === 'steer') return this.dispatch(ref, current, item, true)
    await this.store.update((state) => {
      const queue = state.queues.find(q => q.id === id)
      if (!queue || queue.revision !== revision || locked(state, queue, messageId)) throw failure('stale')
      const from = queue.items.findIndex(entry => entry.messageId === messageId)
      if (from < 0) throw failure('stale')
      if (kind === 'move') {
        if (to === undefined || !Number.isSafeInteger(to) || to < 0 || to >= queue.items.length) throw failure('invalid')
        const range = queue.items.slice(Math.min(from, to), Math.max(from, to) + 1)
        if (range.some(entry => locked(state, queue, entry.messageId))) throw failure('busy')
        queue.items.splice(to, 0, ...queue.items.splice(from, 1))
      } else queue.items.splice(from, 1)
      queue.revision++
    })
    this.wake(ref)
  }

  async view(id: OaSessionId): Promise<SessionState> {
    const state = this.store.state
    const queue = state.queues.find(q => q.id === id)
    if (!queue) return {}
    const items = await Promise.all(queue.items.map(async (item) => {
      const record = receipt(state, queue, item.messageId)
      const prompt = await Promise.all(item.blocks.map(async (block): Promise<PromptBlock> => {
        if (block.type === 'image') return {
          type: 'resource_link', uri: 'oa-queue:' + block.digest, mimeType: block.mimeType, name: 'image',
        }
        return this.store.restore(block)
      }))
      return { messageId: item.messageId, queuedAt: item.queuedAt, prompt, revision: queue.revision,
        sending: locked(state, queue, item.messageId), uncertain: record?.status === 'unknown' }
    }))
    return { queue: items, queueHeld: queue.paused || items.some(item => item.uncertain), queueRevision: queue.revision }
  }

  async image(id: OaSessionId, uri: string) {
    const block = this.get(id)?.items.flatMap(item => item.blocks)
      .find(entry => entry.type === 'image' && 'oa-queue:' + entry.digest === uri)
    if (block?.type !== 'image') throw failure('not-found')
    const value = await this.store.restore(block)
    if (value.type !== 'image') throw failure('invalid')
    return value
  }
}
