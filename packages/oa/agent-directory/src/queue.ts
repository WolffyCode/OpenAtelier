/** Messages that wait for a turn to end. The Host hands them over one at a time, with no window open as well. */
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type {
  ConversationFrame, Destination, ImageBlock, MessageId, PromptBlock, QueueChange, QueuedMessage, SessionRef, SessionState,
} from '@openatelier/agent-contracts/public'
import { remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol'
import { failure } from './failures.ts'
import type { IndexStore, Snapshot } from './index-store.ts'
import { hold, type Operations, type SendTarget } from './operations.ts'

type Queue = Snapshot['queues'][number]
type Waiting = Queue['items'][number]
type StoredBlock = Waiting['blocks'][number]

/** Address of a waiting image, whose content only {@link Queues.image} gives. */
const imageScheme = 'oa-queue:'

/** What the queue uses of the directory. */
export interface QueuePorts {
  /** Follows a conversation without a reader. */
  readonly watch: (ref: SessionRef, signal: AbortSignal) => AsyncIterable<ConversationFrame>
  /** Whether the Session provider is registered and can be followed now. */
  readonly ready: (id: OaSessionId) => boolean
  /** Finds where a Session takes messages, or throws when it takes none now. */
  readonly select: (ref: SessionRef, to: Destination | undefined) => SendTarget
  /** Time before a Session that could not be followed or was busy is tried again. */
  readonly retryMs: number
}

/** What is known of a Session while messages wait for it. */
export interface TurnProgress {
  isIdle: boolean
  hasBegun: boolean
}

/** Track activity before accepting an idle report.
 * @param progress Consumption of the message by the agent.
 * @param frame A conversation change after the send.
 * @param observed Whether the awaited message itself was observed.
 * @returns Whether an idle turn now follows a seen start.
 */
export function trackTurn(progress: TurnProgress, frame: ConversationFrame, observed: boolean): boolean {
  const turn = frame.kind === 'state' ? frame.state.turn : undefined
  const active = frame.kind === 'baseline' ? frame.page.state.turn : turn
  if (observed || active) progress.hasBegun = true
  if (active) progress.isIdle = false
  if (active !== null || !progress.hasBegun) return false
  progress.isIdle = true
  return true
}

interface Watch extends TurnProgress {
  readonly controller: AbortController
  /** The message handed over last. */
  awaited?: MessageId
  retry?: ReturnType<typeof setTimeout>
}

function shownBlock(block: StoredBlock): PromptBlock {
  if (block.type !== 'image') return block as PromptBlock
  return { type: 'resource_link', uri: imageScheme + block.digest, mimeType: block.mimeType, name: 'image' }
}

/** Hands over what waits. Whether a message was sent is only ever read from the journal of sends. */
export class Queues {
  private readonly watches = new Map<OaSessionId, Watch>()
  /** The message each Session is being handed now. */
  private readonly sending = new Map<OaSessionId, MessageId>()
  /** Tries again to store that the user stopped a queue. */
  private readonly holdRetries = new Map<OaSessionId, ReturnType<typeof setTimeout>>()
  private readonly listeners = new Set<() => void>()
  private readonly leaveStore: () => void
  private isClosed = false

  constructor(private readonly store: IndexStore, private readonly operations: Operations, private readonly ports: QueuePorts) {
    this.leaveStore = store.subscribe(() => {
      this.refresh()
      this.publish()
    })
  }

  close(): void {
    this.isClosed = true
    this.leaveStore()
    for (const retry of this.holdRetries.values()) clearTimeout(retry)
    this.holdRetries.clear()
    for (const id of [...this.watches.keys()]) this.unwatch(id)
  }

  /** @returns The disposer. The listener is told whenever a view may have changed. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private publish(): void {
    for (const listener of this.listeners) listener()
  }

  /** Follow every Session a message waits for, and no other. */
  refresh(): void {
    for (const { id, items } of this.store.state.queues) {
      if (items.length === 0 || !this.ports.ready(id)) this.unwatch(id)
      else if (this.watches.has(id)) this.wake(id)
      else this.watch(id)
    }
  }

  isSending(id: OaSessionId, message: MessageId): boolean {
    return this.sending.get(id) === message
  }

  isWaitedFor(id: OaSessionId): boolean {
    const queue = this.of(id)
    return queue !== undefined && queue.items.length > 0 && !this.operations.isHeld(id)
  }

  holds(id: OaSessionId, operationId: Waiting['operationId']): boolean {
    return this.of(id)?.items.some(item => item.operationId === operationId) === true
  }

  /** The user's own message starts a turn, which what waits has to let end.
   * @param id Session the message goes to.
   * @param send Sends it.
   * @returns What `send` answered.
   */
  async letPass<T>(id: OaSessionId, send: () => Promise<T>): Promise<T> {
    const watch = this.watches.get(id)
    if (watch?.isIdle !== true) return send()
    watch.isIdle = false
    watch.hasBegun = false
    try {
      const sent = await send()
      this.retryLater(id, watch)
      return sent
    } catch (error) {
      watch.isIdle = true
      this.wake(id)
      throw error
    }
  }

  /** What waits stays until the user sends something. A full disk does not keep the user from stopping. */
  async pause(id: OaSessionId): Promise<void> {
    if (await this.operations.holdQueue(id)) return
    this.publish()
    this.storeHoldLater(id)
  }

  private storeHoldLater(id: OaSessionId): void {
    clearTimeout(this.holdRetries.get(id))
    this.holdRetries.set(id, setTimeout(() => {
      this.holdRetries.delete(id)
      void this.operations.storeHold(id).then((isStored) => {
        if (!isStored && !this.isClosed) this.storeHoldLater(id)
      })
    }, this.ports.retryMs))
  }

  async change(ref: SessionRef, change: QueueChange): Promise<void> {
    const { id } = ref
    const { messageId } = change
    if (change.kind === 'steer') {
      const item = this.changeable(this.store.state, id, messageId)
      await this.letPass(id, () => this.deliver(ref, item, 'user'))
      return
    }
    await this.store.update((state) => {
      this.changeable(state, id, messageId)
      const queue = state.queues.find(row => row.id === id)
      if (!queue) throw failure('stale')
      const from = queue.items.findIndex(item => item.messageId === messageId)
      if (change.kind === 'move') {
        const { to, revision } = change
        const isPlace = Number.isSafeInteger(to) && to >= 0 && to < queue.items.length
        if (!isPlace) throw failure('invalid')
        if (revision !== queue.revision) throw failure('stale')
        // The one being sent stays first.
        const passed = queue.items.slice(Math.min(from, to), Math.max(from, to) + 1)
        if (passed.some(item => this.isHandedOver(state, id, item.messageId))) throw failure('stale')
        queue.items.splice(to, 0, ...queue.items.splice(from, 1))
      } else queue.items.splice(from, 1)
      queue.revision++
    })
  }

  view(id: OaSessionId): Pick<SessionState, 'queue' | 'queueHeld' | 'queueRevision' | 'queueProblem'> {
    const queue = this.of(id)
    if (!queue) return { queue: [], queueHeld: false }
    const items = queue.items.map(({ messageId, queuedAt, blocks, to }): QueuedMessage => {
      const isSending = this.isSending(id, messageId)
      const isUnclear = !isSending && this.isHandedOver(this.store.state, id, messageId)
      return {
        messageId, queuedAt, prompt: blocks.map(shownBlock), ...to === undefined ? {} : { to },
        ...isSending ? { isSending } : {}, ...isUnclear ? { isUnclear } : {},
      }
    })
    const { problem, revision } = queue
    return { queue: items, queueHeld: items.length > 0 && this.operations.isHeld(id), queueRevision: revision, queueProblem: problem }
  }

  /** @returns The content of a waiting image, or undefined when the address is of no such image. */
  async image(id: OaSessionId, uri: string): Promise<ImageBlock | undefined> {
    if (!uri.startsWith(imageScheme)) return undefined
    const blocks = this.of(id)?.items.flatMap(item => item.blocks) ?? []
    const image = blocks.find(block => block.type === 'image' && imageScheme + block.digest === uri)
    if (image?.type !== 'image') throw failure('not-found')
    return this.store.readImage(image)
  }

  private of(id: OaSessionId): Queue | undefined {
    return this.store.state.queues.find(queue => queue.id === id)
  }

  private isHandedOver(state: Snapshot, id: OaSessionId, message: MessageId): boolean {
    return state.sends.some(send => send.id === id && send.messageId === message)
  }

  /** @throws `stale` when the message no longer waits or is being sent. */
  private changeable(state: Snapshot, id: OaSessionId, message: MessageId): Waiting {
    const item = state.queues.find(queue => queue.id === id)?.items.find(({ messageId }) => messageId === message)
    if (!item || this.isHandedOver(state, id, message)) throw failure('stale')
    return item
  }

  private unwatch(id: OaSessionId): void {
    const watch = this.watches.get(id)
    if (!watch) return
    this.watches.delete(id)
    clearTimeout(watch.retry)
    watch.controller.abort()
  }

  private watch(id: OaSessionId): void {
    const watch: Watch = { controller: new AbortController(), isIdle: false, hasBegun: true }
    this.watches.set(id, watch)
    const { signal } = watch.controller
    const again = (): void => {
      if (this.watches.get(id) !== watch) return
      watch.isIdle = false
      watch.retry = setTimeout(() => {
        this.watches.delete(id)
        this.refresh()
      }, this.ports.retryMs)
    }
    // The directory reports a provider that fails. Here it only means to ask again later.
    this.observe({ id, hostId: this.store.state.hostId }, watch, signal).then(again, again)
  }

  private async observe(ref: SessionRef, watch: Watch, signal: AbortSignal): Promise<void> {
    for await (const frame of this.ports.watch(ref, signal)) {
      const page = frame.kind === 'baseline' ? frame.page : undefined
      const rows = frame.kind === 'upsert' ? [frame.row] : page?.rows ?? []
      let observed = false
      for (const { item } of rows) {
        if (item.kind !== 'update' || item.update.sessionUpdate !== 'user_message_chunk') continue
        // The one waited for shows in a new window as well as by itself, as when the conversation moved with it.
        if (!page || item.update.messageId === watch.awaited) observed = true
        await this.operations.confirm(ref.id, item.update.messageId, 'accepted')
      }
      if (trackTurn(watch, frame, observed)) this.wake(ref.id)
    }
  }

  /** Hand over the first message when the Session is free for it. */
  private wake(id: OaSessionId): void {
    const watch = this.watches.get(id)
    const queue = this.of(id)
    const [item] = queue?.items ?? []
    if (watch?.isIdle !== true || this.sending.has(id) || !item || this.operations.isHeld(id)) return
    // Nothing goes out behind a message nobody knows the outcome of.
    if (this.store.state.sends.some(send => send.id === id && send.status === 'unknown')) return
    watch.isIdle = false
    watch.hasBegun = false
    watch.awaited = item.messageId
    const ref = { id, hostId: this.store.state.hostId }
    this.operations.admit(watch.controller.signal, () => this.deliver(ref, item, 'turn-end')).catch((error: unknown) => {
      // Changed by the user just before: what is first now goes instead.
      if (remoteErrorOf(error)?.code !== 'oa/stale') return
      watch.isIdle = true
      this.wake(id)
    }).finally(() => { this.retryLater(id, watch) })
  }

  /** A turn too short to be seen, or one the agent was busy with, must not leave the rest waiting. The provider refuses a
   * message while a turn runs, so asking once too often does no harm. */
  private retryLater(id: OaSessionId, watch: Watch): void {
    clearTimeout(watch.retry)
    if (this.watches.get(id) !== watch || watch.hasBegun) return
    watch.retry = setTimeout(() => {
      if (watch.hasBegun) return
      watch.hasBegun = true
      watch.isIdle = true
      this.wake(id)
    }, this.ports.retryMs)
  }

  private async deliver(ref: SessionRef, item: Waiting, reason: 'user' | 'turn-end'): Promise<void> {
    const { id } = ref
    const { messageId, digest, operationId } = item
    if (this.sending.has(id)) throw failure('stale')
    this.sending.set(id, messageId)
    try {
      const prompt = await this.restored(id, item)
      const { to } = item
      const { actions, status: now } = this.ports.select(ref, to).binding
      // An agent takes a message put into its turn as the answer to what it asks, and the request as refused.
      if (reason === 'user' && now === 'needs-input') throw failure('busy')
      // It would have to join the turn of an agent the conversation is about to leave. After a turn the index may be behind.
      if (reason === 'user' && to !== undefined && now === 'running') throw failure('busy')
      const whenBusy = actions.includes('steer') ? 'steer' : 'interrupt'
      const input = { operationId, prompt, ...item.from ? { from: item.from } : {}, ...to === undefined ? {} : { to },
        ...reason === 'user' && to === undefined ? { whenBusy } as const : {},
      }
      const { status } = await this.operations.send(ref, input, () => this.ports.select(ref, to), { messageId, digest, reason })
      if (status === 'unknown') throw failure('unknown-result')
    } finally {
      this.sending.delete(id)
      this.publish()
      // The turn may have ended already, which found this message still being sent.
      this.wake(id)
    }
  }

  /** A message without all that belongs to it is not sent. */
  private async restored(id: OaSessionId, { blocks }: Waiting): Promise<PromptBlock[]> {
    try {
      return await Promise.all(blocks.map(async block => block.type === 'image' ? this.store.readImage(block) : block as PromptBlock))
    } catch (error) {
      await this.store.update((state) => { hold(state, id, 'storage') })
      throw failure('storage', error)
    }
  }
}
