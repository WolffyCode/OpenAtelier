/** One observable chat, independent of transport ownership, navigation and rendering. */
import { BackendError, matchesProvider, methods, publicError, timelineFrame } from '@openatelier/contracts-backend'
import type {
  AgentSnapshotPayload, Backend, CreateInput, PermissionDecision, Provider, TimelineWatch,
} from '@openatelier/contracts-backend'
import { Activity } from './activity.ts'
import { Timeline } from './timeline.ts'
import type { ChatModel, ChatState, ChatTarget } from './types.ts'

export type { ChatModel, ChatRow, ChatState, ChatTarget } from './types.ts'

type Connection = {
  client: Backend
  ended?: AbortSignal
  receipts: (() => void)[]
}

function observed(state: ChatState, id: string): boolean {
  return state.rows.some(({ item }) => item.type === 'user_message' &&
    (item.clientMessageId ?? item.messageId) === id)
}

function available(state: ChatState, id: Provider | null): boolean {
  return !!state.bootstrap?.providers.some(provider => provider.id === id && provider.available)
}

function historyOnly(agent: AgentSnapshotPayload | null) {
  return agent?.status === 'closed' && !agent.persistence?.sessionId
}

function checkedAgent(agent: AgentSnapshotPayload, state: ChatState) {
  const selection = state.bootstrap?.providers.find(item => item.id === (state.provider ?? agent.provider))
  if (agent.id !== state.target?.agentId || agent.workspaceId !== state.target.workspaceId ||
    agent.cwd !== state.bootstrap?.workspace?.cwd || !selection || !matchesProvider(selection, agent)) {
    throw new BackendError('oa:error.forbidden')
  }
  if (agent.archivedAt) throw new BackendError('oa:error.unavailable')
  return selection
}

/**
 * @param options - Restore a verified location and optionally check an in-flight delivery by ID.
 * @returns An inert per-card store. Connect with the backend and lifetime signal of the current connection.
 */
export function createChatModel(options: {
  target?: ChatTarget
  pendingMessageId?: string
  draft?: string
  provider?: Provider
} = {}): ChatModel {
  const listeners = new Set<() => void>()
  const activity = new Activity()
  let state: ChatState = {
    connection: 'oa:connecting', bootstrap: null, provider: null, target: options.target ?? null,
    agent: null, draft: options.draft ?? '', rows: [], cursor: null, syncing: false, running: false, stopping: false,
    sending: false, canSend: false, canStop: false, receipt: null, turn: null, permissions: [],
    permissionResult: null, error: null, unsupported: null,
    pending: options.target && options.pendingMessageId
      ? { messageId: options.pendingMessageId, text: '', unconfirmed: true } : null,
  }
  let connection: Connection | undefined
  let generation = 0
  let disposed = false
  let revision = 0
  let retry: { instanceId: string; input: CreateInput } | undefined
  let watch: TimelineWatch | undefined
  let timeline: Timeline | undefined
  let releasing = Promise.resolve()

  function publish(change: Partial<ChatState>): void {
    if (disposed) return
    const next = { ...state, ...change }
    const ready = next.connection === 'oa:ready' && (!next.target || !!next.agent) && !historyOnly(next.agent)
    next.canSend = ready && !next.syncing && !next.sending && !next.pending && !next.running &&
      !next.stopping && !next.permissions.length && available(next, next.provider) && !next.agent?.providerUnavailable &&
      !!next.draft.trim() && next.draft.length <= 1048576
    next.canStop = ready && !!next.agent && next.running && !next.stopping
    state = next
    for (const notify of listeners) {
      try { notify() } catch (error) { globalThis.reportError?.(error) }
    }
  }

  function invalidate(): void {
    generation++
    connection?.ended?.removeEventListener('abort', offline)
    timeline?.clear()
    timeline = undefined
    const previous = watch
    watch = undefined
    if (previous) {
      const released = previous.release().catch((error) => { globalThis.reportError?.(publicError(error)) })
      releasing = Promise.all([releasing, released]).then(() => {})
    }
  }

  function interrupted() {
    if (state.sending && state.pending && !observed(state, state.pending.messageId)) {
      return { ...state.pending, unconfirmed: true }
    }
    return state.sending ? null : state.pending
  }

  function disconnect(error: unknown): void {
    invalidate()
    if (connection?.ended?.aborted) connection = undefined
    const pending = interrupted()
    publish({
      connection: 'oa:offline', syncing: false, sending: false, pending,
      error: publicError(state.sending && pending ? new BackendError('oa:error.unconfirmed') : error),
    })
  }

  function offline(): void {
    disconnect(new BackendError('oa:error.offline'))
  }

  function snapshot(agent: AgentSnapshotPayload): Partial<ChatState> {
    const selection = checkedAgent(agent, state)
    return { ...activity.snapshot(agent, state, selection), provider: selection.id }
  }

  async function observe(client: Backend, agentId: string, owner: number): Promise<void> {
    try {
      const selection = checkedAgent(state.agent!, state)
      let acknowledged = false
      let needsAgent = false
      const validateAgent = (agent: AgentSnapshotPayload) => checkedAgent(agent, state)
      const sync = new Timeline(agentId, selection.id, client, state, validateAgent, (window, page) => {
        if (owner !== generation) return
        const change = needsAgent && page?.agent ? activity.snapshot(page.agent, state, selection) : {}
        if (page) needsAgent = false
        const match = state.pending?.unconfirmed && observed({ ...state, ...window }, state.pending.messageId)
        publish({
          ...window, ...change,
          ...(match ? { pending: null, error: null } : {}),
        })
      }, (error) => { if (owner === generation) disconnect(error) })
      timeline = sync
      if (historyOnly(state.agent)) {
        publish({ error: publicError(new BackendError('oa:error.unavailable', '仅可查看历史记录，无法继续此对话。')) })
        if (owner === generation) sync.resume()
        return
      }
      const cursor = state.cursor
      const stream = cursor
        ? client[methods.watch]([agentId], { cursors: { [agentId]: cursor } })
        : client[methods.watch]([agentId])
      watch = stream
      for await (const item of stream) {
        if (owner !== generation) return
        timelineFrame('oa:model.chat', agentId, item)
        if (item.kind === 'oa:snapshot') {
          acknowledged = true
          const agent = item.value.agents?.[agentId]
          needsAgent = !agent
          if (agent) publish({ ...snapshot(agent), syncing: true })
          if (owner === generation) sync.resume()
          continue
        }
        if (!acknowledged) throw new BackendError('oa:error.invalid')
        const update = item.value
        if (update.type === 'agent_stream') {
          const event = update.payload.event
          if (event.provider !== selection.id) throw new BackendError('oa:error.forbidden')
          if (event.type === 'timeline') sync.append(update.payload)
          else {
            const change = activity.update(event, state, selection)
            if (change) {
              needsAgent = false
              publish(change)
            }
          }
        } else if (update.type === 'agent.timeline.rewind') {
          const { epoch, seq } = update.payload
          if (state.cursor?.epoch !== epoch || seq > state.cursor.seq) sync.reset(epoch)
        } else if (update.type === 'agent.timeline.replacement') sync.reset(update.payload.epoch)
      }
      if (owner === generation) offline()
    } catch (error) {
      if (owner === generation) disconnect(error)
    }
  }

  function current(source: Connection): boolean {
    return source === connection && !disposed && !source.ended?.aborted
  }

  // A refresh replaces the observation. Only a verified target on the original
  // connection can accept an outstanding permission or cancellation receipt.
  function settle(source: Connection, apply: () => void): void {
    if (!current(source)) return
    if (state.connection === 'oa:ready') apply()
    else source.receipts.push(apply)
  }

  async function load(source: Connection): Promise<void> {
    if (disposed) return
    invalidate()
    const owner = generation
    connection = source
    const { client, ended } = source
    if (ended?.aborted) return offline()
    ended?.addEventListener('abort', offline, { once: true })
    publish({ connection: 'oa:connecting', error: null, syncing: !!state.target, pending: interrupted(), sending: false })
    try {
      const bootstrap = await client[methods.bootstrap]()
      if (owner !== generation) return
      const { workspace, status, instanceId } = bootstrap
      if (status !== 'oa:ready' || !workspace) {
        publish({ bootstrap, connection: status, syncing: false, error: publicError(new BackendError('oa:error.unavailable')) })
        return
      }
      const target = state.target
      if (!target) {
        const provider = state.provider ?? options.provider ?? bootstrap.providers.find(p => p.available)?.id ?? null
        publish({ bootstrap, provider, connection: status })
        return
      }
      if (instanceId !== target.instanceId || workspace.id !== target.workspaceId) {
        throw new BackendError('oa:error.forbidden')
      }
      publish({ bootstrap })
      const result = await client[methods.get]({ agentId: target.agentId })
      if (owner !== generation) return
      if (!result) throw new BackendError('oa:error.not-found')
      retry = undefined
      publish({ ...snapshot(result.agent), connection: status })
      for (const apply of source.receipts.splice(0)) settle(source, apply)
      if (owner === generation) void observe(client, target.agentId, owner)
    } catch (error) {
      if (owner === generation) disconnect(error)
    }
  }

  async function refresh(): Promise<void> {
    if (connection && !connection.ended?.aborted && !state.sending) await load(connection)
  }

  async function refreshProviders(): Promise<void> {
    const source = connection
    const initial = state.bootstrap
    const owner = generation
    if (!source || !current(source) || !initial?.workspace || state.connection !== 'oa:ready') return
    try {
      const bootstrap = await source.client[methods.bootstrap]()
      if (owner !== generation || !current(source) || state.bootstrap !== initial) return
      if (bootstrap.status !== 'oa:ready' || bootstrap.instanceId !== initial.instanceId ||
          bootstrap.workspace?.id !== initial.workspace.id || bootstrap.workspace.cwd !== initial.workspace.cwd) {
        throw new BackendError('oa:error.forbidden')
      }
      if (state.agent) checkedAgent(state.agent, { ...state, bootstrap })
      const provider = state.provider ?? bootstrap.providers.find(p => p.available)?.id ?? null
      publish({ bootstrap, provider })
    } catch (error) {
      if (owner === generation && current(source) && state.bootstrap === initial) disconnect(error)
    }
  }

  async function send(): Promise<void> {
    const { draft, provider, bootstrap, agent } = state
    const client = connection?.client
    if (disposed || !state.canSend || !client || !provider || !bootstrap?.workspace) return
    const owner = generation
    const workspaceId = bootstrap.workspace.id
    const instanceId = bootstrap.instanceId
    const prior = !agent && retry?.instanceId === instanceId && retry.input.initialPrompt === draft &&
      retry.input.provider === provider && retry.input.workspaceId === workspaceId ? retry.input : undefined
    const agentId = agent?.id ?? prior?.agentId ?? crypto.randomUUID()
    const messageId = prior?.clientMessageId ?? crypto.randomUUID()
    const pending = { messageId, text: draft, unconfirmed: false }
    const sentRevision = ++revision
    const turn = state.turn
    publish({
      ...activity.clearDecision(state), target: { agentId, workspaceId, instanceId }, pending, draft: '', error: null, sending: true, receipt: null,
    })
    if (owner !== generation) return
    let acknowledged = false
    try {
      if (!agent) {
        const input = prior ?? { agentId, workspaceId, provider, initialPrompt: draft,
          idempotencyKey: crypto.randomUUID(), clientMessageId: messageId }
        retry = { instanceId, input }
        const created = await client[methods.create](input)
        acknowledged = true
        if (owner !== generation) return
        const change = snapshot(created)
        retry = undefined
        publish({ ...change, pending: null, sending: false, syncing: true })
        if (owner === generation) void observe(client, agentId, owner)
      } else {
        const receipt = await client[methods.send](agentId, draft, { messageId })
        if (owner !== generation) return
        if (receipt.messageId && receipt.messageId !== messageId) throw new BackendError('oa:error.unconfirmed')
        const started = state.turn === turn
        publish({ receipt, pending: null, sending: false, ...(started ? { running: true, turn: null } : {}) })
      }
    } catch (error) {
      if (owner !== generation) return
      if (observed(state, messageId)) {
        publish({ sending: false, pending: null })
        return
      }
      const failure = publicError(error)
      if (acknowledged || ['oa:error.unconfirmed', 'oa:error.timeout', 'oa:error.internal'].includes(failure.code)) {
        publish({ pending: { ...pending, unconfirmed: true }, sending: false,
          error: acknowledged ? failure : publicError(new BackendError('oa:error.unconfirmed')) })
        return
      }
      publish({
        error: failure, sending: false, pending: null, target: agent ? state.target : null,
        draft: revision === sentRevision ? draft : state.draft,
      })
    }
  }

  async function stop(): Promise<void> {
    const source = connection
    if (disposed || !source || !state.canStop || !state.agent) return
    const agentId = state.agent.id
    const { client } = source
    const operation = activity.beginStop()
    publish({ stopping: true, error: null })
    try {
      if (current(source)) await client[methods.cancel](agentId)
    } catch (error) {
      const failure = publicError(error)
      settle(source, () => {
        const stopping = failure.code === 'oa:error.unconfirmed'
        if (activity.rejectStop(operation, stopping)) publish({ stopping, error: failure })
      })
    }
  }

  async function respond(requestId: string, decision: PermissionDecision): Promise<void> {
    const source = connection
    const prompt = state.permissions.find(p => p.request.id === requestId)
    if (disposed || !source || !state.agent || historyOnly(state.agent) || state.connection !== 'oa:ready' || state.stopping ||
      !prompt?.supported || prompt.responding || !['allow', 'deny'].includes(decision.behavior) ||
      Object.keys(decision).length !== 1) return
    const agentId = state.agent.id
    const { client } = source
    publish(activity.beginDecision(requestId, state))
    try {
      if (!current(source)) return
      const result = await client[methods.respond](agentId, requestId, decision)
      if (result.agentId !== agentId || result.requestId !== requestId) throw new BackendError('oa:error.conflict')
      settle(source, () => {
        const change = activity.resolve(result, state)
        if (change) publish(change)
      })
    } catch (error) {
      const failure = publicError(error)
      settle(source, () => {
        if (!state.permissions.some(p => p.request.id === requestId)) return
        publish(activity.rejectDecision(requestId, state, failure))
      })
    }
  }

  return {
    getSnapshot: () => state,
    subscribe(listener) {
      if (!disposed) listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    reportConnectionFailure(error) {
      if (disposed || (connection && !connection.ended?.aborted)) return
      publish({ connection: 'oa:offline', error: publicError(new BackendError(error.code)) })
    },
    connect(client, ended) {
      return load({ client, ended, receipts: [] })
    },
    refresh, refreshProviders, send, stop, respond,
    setProvider(provider) {
      if (!state.target && available(state, provider)) publish({ provider })
    },
    setDraft(draft) {
      revision++
      publish({ draft })
    },
    dispose() {
      disposed = true
      invalidate()
      connection = undefined
      listeners.clear()
      return releasing
    },
  }
}
