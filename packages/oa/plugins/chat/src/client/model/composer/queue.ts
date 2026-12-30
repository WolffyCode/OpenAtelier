import { methods, remoteError, type QueueSnapshot } from '@openatelier/contracts-backend'
import type { ChatCalls, PartHost } from '../types.ts'
import { hasTwoDrafts } from './kept.ts'
import type { ComposerState, MessageContent } from './types.ts'

type Item = NonNullable<QueueSnapshot['data']>['items'][number]
type Action = 'edit' | 'remove' | 'promote'

function editable(item: Item) {
  return item.sender.kind === 'user' && !item.providerSwitch &&
    (item.attachments ?? []).every(attachment => attachment.type === 'uploaded_file')
}

function contentOf({ text, attachments = [] }: Item): MessageContent {
  return { text, attachments: attachments.filter(file => file.type === 'uploaded_file') }
}

const loading: QueueSnapshot = { status: 'loading', data: null, pending: new Set(),
  hasOlder: false, loadingOlder: false, error: null }

/** The subscription belongs to the conversation, not to a mounted queue bar. */
export function messageQueue({ api, read, write }: PartHost<ComposerState>,
  restore: (content: MessageContent, kept: ComposerState['kept']) => void, saved: () => Promise<void>) {
  let active: ReturnType<typeof open> | undefined
  function open(client: ChatCalls, agentId: string) {
    const stream = client.subscribe(methods.watchQueue, [agentId])
    return { client, agentId, stream, snapshot: loading, busy: new Set<string>(), removed: new Set<string>() }
  }

  function publish(owner: NonNullable<typeof active>) {
    if (active !== owner) return
    const { snapshot, busy, removed } = owner
    let data = snapshot.data
    if (data && removed.size) {
      const items = data.items.filter(item => !removed.has(item.id))
      data = { ...data, items, byId: new Map(items.map(item => [item.id, item])) }
    }
    write({ queue: { ...snapshot, data, pending: new Set([...snapshot.pending, ...busy]) } })
  }

  function close() {
    const owner = active
    active = undefined
    if (owner) void owner.stream.release().catch(error => globalThis.reportError(error))
    if (read().composer.queue) write({ queue: null, queueError: null })
  }

  async function observe(owner: NonNullable<typeof active>) {
    try {
      for await (const snapshot of owner.stream) {
        if (active !== owner) return
        owner.snapshot = snapshot
        for (const id of owner.removed) {
          if (!owner.busy.has(id) && snapshot.data && !snapshot.data.byId.has(id)) owner.removed.delete(id)
        }
        publish(owner)
      }
      throw new Error('排队连接已断开')
    } catch (error) {
      if (active !== owner) return
      close()
      failed(error)
    }
  }

  function failed(reason: unknown) {
    const error = reason instanceof Error ? reason : Object.assign(new Error(), remoteError(reason))
    write({ queue: { ...loading, status: 'error', error } })
  }

  function connect() {
    const client = api()
    const { agent, restoring } = read().session
    if (!agent || agent.archivedAt || restoring) return close()
    const agentId = agent.id
    if (!client || (active?.client === client && active.agentId === agentId)) return
    close()
    try {
      const owner = active = open(client, agentId)
      publish(owner)
      void observe(owner)
    } catch (error) {
      failed(error)
    }
  }

  async function retryQueue() {
    const owner = active
    if (!owner) return connect()
    try {
      await owner.client.invoke(methods.retryQueue, [owner.agentId])
    } catch (error) {
      if (active === owner) write({ queueError: remoteError(error) })
    }
  }

  function drop(id: string) {
    write({ kept: read().composer.kept.filter(message => message.id !== id) })
  }

  /** The withdrawal is the only thing that takes it out of the queue, so the tab has it stored before asking for that. */
  async function hold(item: Item) {
    const id = crypto.randomUUID()
    write({ kept: [...read().composer.kept, { id, ...contentOf(item), step: 'withdrawing', queuedId: item.id, active: true }] })
    try { await saved() } catch (error) {
      drop(id)
      throw error
    }
    return id
  }

  /** The reply is unknown. While the queue has the message it is still there, and only once it is gone the tab offers it. */
  function release(id: string) {
    const { kept } = read().composer
    if (!kept.some(message => message.id === id)) return
    write({ kept: kept.map(({ active, ...message }) => message.id === id || !active ? message : { ...message, active }) })
  }

  function withdrawn(id: string, item: Item) {
    const { kept } = read().composer
    // Another window has already put it back or dropped it.
    if (!kept.some(message => message.id === id)) return
    // Only one withdrawal can take it out. An earlier one of the same message whose reply was lost did not.
    const rest = kept.filter(message => message.id !== id && message.queuedId !== item.id)
    // Two windows cannot both write the one input. What each took out stays apart until the user puts it back.
    const isAnotherWindowEditing = rest.some(message => message.step === 'withdrawing' && !message.active)
    if (isAnotherWindowEditing) write({ kept: [...rest, { id, ...contentOf(item), step: 'unsent' }] })
    else restore(contentOf(item), rest)
  }

  async function perform(id: string, action: Action) {
    const owner = active
    const { composer } = read()
    const { queue } = composer
    const row = queue?.data?.byId.get(id)
    if (!owner || owner.client !== api() || !queue || !row || row.state === 'dispatching' ||
        queue.pending.has(id) || read().session.agent?.archivedAt) return false
    if (action === 'edit' && (!editable(row) || hasTwoDrafts(composer))) {
      write({ queueError: remoteError(new Error('请先处理输入框上方的消息，或检查这句能否编辑。')) })
      return false
    }
    owner.busy.add(id)
    if (action === 'remove') owner.removed.add(id)
    write({ queueError: null })
    publish(owner)
    let held: string | undefined
    try {
      if (action === 'promote') {
        const result = await owner.client.invoke(methods.promoteQueued, [owner.agentId, id, 'steer'])
        if (active !== owner) return
        if (!result.promoted) throw new Error('这句已经在发送或已不在队列中。')
        if (result.dispatchedIds?.length === 0) throw new Error('这句还没有送达，请核对队列。')
        return true
      }
      if (action === 'edit') held = await hold(row)
      if (active !== owner) {
        if (held) drop(held)
        return
      }
      const result = await owner.client.invoke(methods.withdrawQueued, [owner.agentId, id])
      if (active !== owner) return
      if (!result.withdrawn) {
        if (held) drop(held)
        throw new Error('这句已经在发送或已不在队列中。')
      }
      if (held) {
        const item = result.item
        if (item.id !== id || !editable(item)) throw new Error('撤回的消息与原文不符。')
        owner.removed.add(id)
        withdrawn(held, item)
      }
    } catch (error) {
      owner.removed.delete(id)
      if (active === owner) write({ queueError: remoteError(error) })
    } finally {
      if (held) release(held)
      owner.busy.delete(id)
      if (!owner.snapshot.data?.byId.has(id)) owner.removed.delete(id)
      publish(owner)
    }
  }

  return {
    connect, close,
    commands: {
      retryQueue,
      editQueued: async (id: string) => { await perform(id, 'edit') },
      removeQueued: async (id: string) => { await perform(id, 'remove') },
      sendQueuedNow: async (id: string) => (await perform(id, 'promote')) === true,
    },
  }
}
