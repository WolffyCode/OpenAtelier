/** One host's complete conversation list, including archived conversations. */
import { brandString } from '@deepseek-ai/dsh-brand'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type { AgentId, Capability, SessionEntry, SupplierId } from '@openatelier/agent-contracts/public'
import type {
  AgentSnapshotPayload, BackendCalls, HostBackend, HostId, MutableDaemonConfig, SessionOutboundMessage,
} from '@openatelier/backend-contract'

type Agent = AgentSnapshotPayload
type Phase = 'loading' | 'ready' | 'stale'
type Page = Awaited<ReturnType<BackendCalls['agents.list']>>
type Change = Extract<SessionOutboundMessage, { type: 'agent_update' }>['payload']
type AgentWatch = ReturnType<BackendCalls['agents.watch']>
const query = { filter: { includeArchived: true }, page: { limit: 200 } }

/** The raw snapshots shared by the tree, open conversations, approval cards and model controls. */
export interface Conversations {
  readonly agents: HostObservable<ReadonlyMap<string, Agent>>
  readonly phase: HostObservable<Phase>
  /**
   * Make a created or imported conversation available before its subscription update arrives.
   * @param agent - Snapshot returned by the operation.
   */
  put(agent: Agent): void
}

function applyChange(agents: Map<string, Agent>, change: Change): boolean {
  if (change.kind === 'remove') return agents.delete(change.agentId)
  const { agent } = change
  const previous = agents.get(agent.id)
  if (previous && Date.parse(previous.updatedAt) > Date.parse(agent.updatedAt)) return false
  if (agent.background || agent.internal) return agents.delete(agent.id)
  agents.set(agent.id, agent)
  return true
}

function disconnected(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('code' in error)) return false
  return error.code === 'DAEMON_CONNECTION_LOST' || error.code === 'oa/kernel-offline'
}

/**
 * @param host - Backend of the host whose conversations are visible.
 * @param signal - Aborting closes both subscriptions and discards outstanding pages.
 * @returns A live list. A disconnected host keeps its last complete list until the next snapshot is complete.
 */
export function createConversations(host: HostBackend, signal: AbortSignal): Conversations {
  const agents = createSnapshotStore<ReadonlyMap<string, Agent>>(new Map())
  const phase = createSnapshotStore<Phase>('loading')
  let stream: AgentWatch | undefined
  let pending: Change[] | undefined
  let online = false

  function publish(change: Change) {
    const next = new Map(agents.getSnapshot())
    if (applyChange(next, change)) agents.set(next)
  }

  function stale() {
    pending = undefined
    phase.set('stale')
  }

  function stopStream() {
    stream?.dispose()
    stream = undefined
    pending = undefined
  }

  async function replace(first: Page, changes: Change[]) {
    const previous = agents.getSnapshot()
    // Before the first page, the only visible conversations are local creates or imports.
    const next = new Map(phase.getSnapshot() === 'loading' ? previous : undefined)
    let page = first
    for (;;) {
      for (const { agent } of page.entries) {
        // Only keep previous rows that still occur in this snapshot. A missing id may have been deleted offline.
        const known = previous.get(agent.id)
        if (known && !next.has(agent.id)) next.set(agent.id, known)
        applyChange(next, { kind: 'upsert', agent })
      }
      if (!page.pageInfo.hasMore) break
      const cursor = page.pageInfo.nextCursor
      if (!cursor) throw /* plain-error: The subscription supplied an incomplete page. */ new Error('Missing conversation page cursor')
      page = await host.agents.list({ filter: query.filter, page: { ...query.page, cursor } })
      if (pending !== changes) return
    }
    for (const change of changes) applyChange(next, change)
    pending = undefined
    agents.set(next)
    phase.set('ready')
  }

  async function readAgents(watch: AgentWatch) {
    try {
      for await (const item of watch) {
        if (stream !== watch) return
        if (!online) continue
        if (item.kind === 'snapshot') {
          // Keep consuming the stream during pagination. A newer snapshot supersedes this particular buffer.
          const changes: Change[] = []
          pending = changes
          void replace(item.value, changes).catch((error: unknown) => {
            if (pending !== changes) return
            stale()
            if (!disconnected(error)) console.error(error)
          })
        } else if (item.value.type === 'agent_update') {
          if (pending) pending.push(item.value.payload)
          else if (phase.getSnapshot() === 'ready') publish(item.value.payload)
        }
      }
    } catch (error) {
      if (watch === stream && !disconnected(error)) console.error(error)
    } finally {
      if (watch === stream) {
        stopStream()
        stale()
      }
    }
  }

  async function readKernel() {
    const kernel = host.kernel.watch()
    const stop = () => {
      kernel.dispose()
      stopStream()
    }
    signal.addEventListener('abort', stop, { once: true })
    try {
      for await (const { value } of kernel) {
        if (signal.aborted) return
        online = value.state === 'online'
        if (!online) {
          if (value.state === 'offline') stopStream()
          if (value.state !== 'starting') stale()
        } else if (!stream) {
          stream = host.agents.watch(query)
          void readAgents(stream)
        }
      }
    } finally {
      signal.removeEventListener('abort', stop)
      if (!signal.aborted) {
        stop()
        stale()
      }
    }
  }

  async function followKernel() {
    while (!signal.aborted) {
      try {
        await readKernel()
        return
      } catch (error) {
        if (!disconnected(error)) throw error
      }
    }
  }

  void followKernel().catch((error: unknown) => { console.error(error) })
  return {
    agents, phase,
    put(agent) {
      if (signal.aborted) return
      const change = { kind: 'upsert', agent } as const
      pending?.push(change)
      publish(change)
    },
  }
}

interface EntryContext {
  hostId: HostId
  serverId: string
  providers: MutableDaemonConfig['providers']
  agents: ReadonlyMap<string, Agent>
  parent: { serverId: string; agentId: string } | null
}

const claudeModes = ['default', 'acceptEdits', 'auto', 'bypassPermissions']

function modeOf(agent: Agent, cli: string) {
  if (cli !== 'claude' || agent.currentModeId !== 'plan') return agent.currentModeId
  const chosen = agent.metadata?.['oa.chosenMode']
  if (typeof chosen === 'string' && chosen !== 'plan' &&
    (claudeModes.includes(chosen) || agent.availableModes.some(mode => mode.id === chosen))) return chosen
  return 'default'
}

/**
 * @param agent - Unmodified conversation snapshot.
 * @param context - This host's provider configuration and conversations, with the parent address resolved from labels.
 * @returns The session fields consumed by the tree, tabs and status marks.
 */
export function entryOf(agent: Agent, context: EntryContext): SessionEntry {
  const { hostId, serverId, providers, agents, parent } = context
  const provider = providers[agent.provider]
  const cli = typeof provider?.extends === 'string' ? provider.extends : agent.provider
  const localParent = parent?.serverId === serverId ? parent.agentId : undefined
  const archived = !!agent.archivedAt
  const reachable = agent.providerUnavailable !== true
  const unread = agent.requiresAttention === true && agent.attentionReason !== 'permission'
  let status: SessionEntry['status'] = agent.status === 'initializing' ? 'running' : agent.status
  if (agent.pendingPermissions.length) status = 'needs-input'
  const busy = status === 'running' || status === 'needs-input'
  const awaiting = !busy && ((agent.waitingOn ?? 0) > 0 || (agent.backgroundWork?.count ?? 0) > 0)
  let recovery: SessionEntry['recovery'] = 'ready'
  if (agent.status === 'closed') recovery = agent.persistence ? 'requires-resume' : 'history-only'

  const actions: Capability[] = ['follow', 'earlier', 'search', 'follow-task', 'fork']
  if (reachable && !archived) {
    if (recovery !== 'history-only') {
      actions.push('configure', 'move')
      if (provider || agent.provider === 'claude' || agent.provider === 'codex') {
        actions.push('send', 'cancel', 'respond', 'reconcile', 'queue')
        if (busy) actions.push('steer', 'interrupt')
        else if (cli === 'claude') actions.push('rewind-conversation', 'rewind-files', 'add-directory')
        else if (cli === 'codex') actions.push('rewind-conversation')
      }
    }
    actions.push('stop-task', 'archive-task')
  }
  actions.push('rename', archived ? 'unarchive' : 'archive')
  if (unread) actions.push('mark-read')

  const modeId = modeOf(agent, cli)
  const strengthId = agent.effectiveThinkingOptionId ?? agent.thinkingOptionId
  const { contextWindowUsedTokens: used, contextWindowMaxTokens: size } = agent.lastUsage ?? {}
  const capacity = size === undefined ? {} : { size }
  return {
    ref: { hostId, id: brandString<OaSessionId>(agent.id) },
    agentId: brandString<AgentId>(cli === 'claude' ? 'claude-code' : cli),
    supplierId: brandString<SupplierId>(agent.provider),
    title: agent.title ?? '', cwd: agent.cwd, modelId: agent.model ?? '',
    updatedAt: Date.parse(agent.updatedAt), lastPromptAt: Date.parse(agent.lastUserMessageAt ?? agent.createdAt),
    ...(localParent ? { parent: { hostId, id: brandString<OaSessionId>(localParent) } } : {}),
    archived,
    ...(agent.archivedAt ? { archivedAt: Date.parse(agent.archivedAt) } : {}),
    ...(archived && localParent && agents.get(localParent)?.archivedAt ? { isArchivedAlong: true } : {}),
    unread, reachable, status, recovery, actions,
    ...(awaiting ? { isAwaiting: true } : {}),
    ...(modeId ? { modeId } : {}),
    ...(strengthId ? { strengthId } : {}),
    ...(used === undefined ? {} : { context: { used, ...capacity } }),
  }
}
