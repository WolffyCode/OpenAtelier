/** One host's complete conversation list, including archived conversations. */
import { brandString } from '@deepseek-ai/dsh-brand'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type { AgentId, Capability, SessionEntry, SupplierId } from '@openatelier/agent-contracts/public'
import { getParentAddressFromLabels } from '@openatelier/backend-contract'
import type {
  AgentSnapshotPayload, BackendCalls, HostBackend, HostId, MutableDaemonConfig, SessionOutboundMessage,
} from '@openatelier/backend-contract'

type Agent = AgentSnapshotPayload
type Phase = 'loading' | 'ready' | 'stale'
type Page = Awaited<ReturnType<BackendCalls['agents.list']>>
type Change = Extract<SessionOutboundMessage, { type: 'agent_update' }>['payload'] | { kind: 'put'; agent: Agent }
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

const firstRetryMs = 500
const longestRetryMs = 30_000
const stableConnectionMs = 5000

function upsert(agents: Map<string, Agent>, agent: Agent, pushed = false): boolean {
  const previous = agents.get(agent.id)
  if (previous && Date.parse(previous.updatedAt) > Date.parse(agent.updatedAt)) {
    // Usage can arrive on a delayed push without advancing the conversation timestamp.
    if (!pushed || (!agent.lastUsage && !agent.sessionMetrics)) return false
    agents.set(agent.id, {
      ...previous,
      ...(agent.lastUsage ? { lastUsage: agent.lastUsage } : {}),
      ...(agent.sessionMetrics ? { sessionMetrics: agent.sessionMetrics } : {}),
    })
    return true
  }
  if (agent.background || agent.internal) return agents.delete(agent.id)
  agents.set(agent.id, agent)
  return true
}

function report(step: string, error: unknown) {
  const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined
  if (code === 'DAEMON_CONNECTION_LOST' || code === 'oa/kernel-offline') return
  console.error(step, typeof code === 'string' ? code : undefined)
}

/**
 * @param host - Backend of the host whose conversations are visible.
 * @param signal - Aborting closes both subscriptions and discards outstanding pages and retries.
 * @returns The latest complete directory, or just local creates and imports until the first full read.
 */
export function createConversations(host: HostBackend, signal: AbortSignal): Conversations {
  const agents = createSnapshotStore<ReadonlyMap<string, Agent>>(new Map())
  const phase = createSnapshotStore<Phase>('loading')
  let kernel: ReturnType<BackendCalls['kernel.watch']> | undefined
  let stream: AgentWatch | undefined
  let pending: Change[] | undefined
  let online = false
  let retry: ReturnType<typeof setTimeout> | undefined
  let delay = firstRetryMs
  let readySince: number | undefined
  let checking: Set<string> | undefined
  const removals = new Set<string>()

  function publish(agent: Agent, pushed: boolean) {
    const next = new Map(agents.getSnapshot())
    if (!upsert(next, agent, pushed)) return
    checking?.delete(agent.id)
    removals.delete(agent.id)
    agents.set(next)
  }

  function cancelRetry() {
    clearTimeout(retry)
    retry = undefined
  }

  function invalidate() {
    pending = undefined
    checking = undefined
    removals.clear()
    if (readySince !== undefined && Date.now() - readySince >= stableConnectionMs) delay = firstRetryMs
    readySince = undefined
    if (phase.getSnapshot() === 'ready') phase.set('stale')
  }

  function stopStream() {
    stream?.dispose()
    stream = undefined
    invalidate()
  }

  function retryLater() {
    if (signal.aborted || retry !== undefined || (kernel && !online)) return
    retry = setTimeout(() => {
      retry = undefined
      if (!kernel) void readKernel()
      else if (online) resume()
    }, delay)
    delay = Math.min(delay * 2, longestRetryMs)
  }

  async function pages(source: 'list' | 'history', read: Change[] | Set<string>, first?: Page) {
    const next = new Map<string, Agent>()
    const fetch = host.agents[source]
    let page = first ?? await fetch(query)
    while (pending === read || checking === read) {
      for (const { agent } of page.entries) upsert(next, agent)
      if (!page.pageInfo.hasMore) return next
      const cursor = page.pageInfo.nextCursor
      if (!cursor) throw /* plain-error: A partial list cannot replace the visible directory. */ new Error('Missing conversation page cursor')
      page = await fetch({ filter: query.filter, page: { ...query.page, cursor } })
    }
    return undefined
  }

  async function confirmRemovals() {
    const batch = new Set(removals)
    removals.clear()
    checking = batch
    try {
      const history = await pages('history', batch)
      if (!history || checking !== batch) return
      // Only the removed ids waited for history. New pushes have already changed the other rows.
      const next = new Map(agents.getSnapshot())
      for (const id of batch) {
        const saved = history.get(id)
        if (saved) next.set(id, saved)
        else next.delete(id)
      }
      checking = undefined
      if (batch.size) agents.set(next)
      if (removals.size) void confirmRemovals()
    } catch (error) {
      if (checking !== batch) return
      report('agents.history', error)
      invalidate()
      retryLater()
    }
  }

  function remove(id: string) {
    if (phase.getSnapshot() === 'loading') {
      const next = new Map(agents.getSnapshot())
      if (next.delete(id)) agents.set(next)
      return
    }
    removals.add(id)
    checking?.delete(id)
    if (!checking) void confirmRemovals()
  }

  async function replace(first?: Page) {
    cancelRetry()
    checking = undefined
    removals.clear()
    const changes: Change[] = []
    pending = changes
    try {
      // On a full read, even an earlier archived timestamp supersedes the previous directory.
      const initial = phase.getSnapshot() === 'loading' ? agents.getSnapshot() : undefined
      const next = await pages('list', changes, first)
      if (!next || pending !== changes) return
      let applied = 0
      do {
        // A removal can mean the provider disappeared. Confirm against history *after* the event.
        const through = changes.length
        const history = await pages('history', changes)
        if (!history || pending !== changes) return
        if (applied === 0) {
          for (const [id, agent] of history) if (!next.has(id)) next.set(id, agent)
          if (initial) for (const agent of initial.values()) upsert(next, agent)
        }
        for (const change of changes.slice(applied)) {
          if (change.kind === 'remove') {
            if (applied >= through) break
            const saved = history.get(change.agentId)
            if (saved) next.set(change.agentId, saved)
            else next.delete(change.agentId)
          } else {
            upsert(next, change.agent, change.kind === 'upsert')
          }
          applied++
        }
      } while (applied < changes.length)
      pending = undefined
      readySince ??= Date.now()
      agents.set(next)
      phase.set('ready')
    } catch (error) {
      if (pending !== changes) return
      report('agents.list', error)
      invalidate()
      retryLater()
    }
  }

  async function readAgents(watch: AgentWatch) {
    try {
      for await (const item of watch) {
        if (stream !== watch) return
        // The snapshot and the kernel's online notification travel on independent streams.
        if (item.kind === 'snapshot') {
          void replace(item.value)
        } else if (item.value.type === 'agent_update') {
          const change = item.value.payload
          if (pending) {
            pending.push(change)
            if (change.kind === 'remove' && phase.getSnapshot() === 'loading') remove(change.agentId)
          } else if (change.kind === 'upsert') publish(change.agent, true)
          else remove(change.agentId)
        }
      }
    } catch (error) {
      if (watch === stream) report('agents.watch', error)
    } finally {
      if (watch === stream) {
        stopStream()
        retryLater()
      }
    }
  }

  function resume() {
    if (!stream) {
      try {
        stream = host.agents.watch(query)
        void readAgents(stream)
      } catch (error) {
        report('agents.watch', error)
        retryLater()
      }
    } else if (!pending && phase.getSnapshot() !== 'ready') {
      void replace()
    }
  }

  async function readKernel() {
    try {
      kernel = host.kernel.watch()
      for await (const { value } of kernel) {
        if (signal.aborted) return
        online = value.state === 'online'
        cancelRetry()
        if (online) resume()
        else if (value.state === 'reconnecting') invalidate()
        else stopStream()
      }
    } catch (error) {
      if (!signal.aborted) report('kernel.watch', error)
    } finally {
      kernel?.dispose()
      kernel = undefined
      online = false
      stopStream()
      retryLater()
    }
  }

  if (!signal.aborted) {
    signal.addEventListener('abort', () => {
      cancelRetry()
      kernel?.dispose()
      stopStream()
    }, { once: true })
    void readKernel()
  }
  return {
    agents, phase,
    put(agent) {
      if (signal.aborted) return
      pending?.push({ kind: 'put', agent })
      publish(agent, false)
    },
  }
}

interface EntryContext {
  hostId: HostId
  serverId: string
  providers: MutableDaemonConfig['providers']
  agents: ReadonlyMap<string, Agent>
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
 * @param context - This host's provider configuration and conversation snapshots.
 * @returns The session fields consumed by the tree, tabs and status marks.
 */
export function entryOf(agent: Agent, context: EntryContext): SessionEntry {
  const { hostId, serverId, providers, agents } = context
  const parent = getParentAddressFromLabels(agent.labels, serverId)
  const provider = providers[agent.provider]
  let cli = typeof provider?.extends === 'string' ? provider.extends : agent.provider
  if (!provider) {
    if (cli.startsWith('claude-')) cli = 'claude'
    else if (cli.startsWith('codex-')) cli = 'codex'
  }
  const localParent = parent?.serverId === serverId ? parent.agentId : undefined
  const archived = !!agent.archivedAt
  const reachable = !!provider || agent.provider === 'claude' || agent.provider === 'codex'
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
      actions.push('send', 'cancel', 'respond', 'reconcile', 'queue')
      if (busy) actions.push('steer', 'interrupt')
      else if (cli === 'claude') actions.push('rewind-conversation', 'rewind-files', 'add-directory')
      else if (cli === 'codex') actions.push('rewind-conversation')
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
    title: agent.title ?? '', cwd: agent.cwd,
    ...(agent.model ? { modelId: agent.model } : {}),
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
