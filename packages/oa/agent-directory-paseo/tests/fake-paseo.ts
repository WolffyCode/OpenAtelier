/** Structural doubles at the official client and runtime boundaries. They prove mapping and ordering, not a released daemon. */
import { vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { HostId } from '@openatelier/agent-contracts/public'
import type { Health } from '@openatelier/agent-contracts/host'
import type { Lease, Runtime } from '@openatelier/paseo-runtime'
import type { AgentId, Question, Unshown } from '@openatelier/agent-contracts/public'
import { type PaseoAgent, providerKey, type SearchScope } from '../src/agent.ts'
import type {
  RecentSession, UsageReport,
  AgentSnapshot, AgentsPage, AgentsQuery, BackgroundItem, Controls, CreateRequest, Draft, ObservedEvent, PaseoClient, ProviderSnapshot,
  QueuedItem, SlashCommand, Subagent, SubagentPage, TimelineMatches, Observation, TimelinePage, TimelineQuery,
} from '../src/client.ts'
import { PaseoLaunches } from '../src/launches.ts'
import { noResources } from '../../agent-directory/tests/support/extensions.ts'
import { UpdateBuffer } from '../src/update-buffer.ts'

type Listener = Parameters<PaseoClient['subscribe']>[0]
type SendOptions = Parameters<PaseoClient['sendAgentMessage']>[2]
type Installation = Awaited<ReturnType<PaseoClient['inspectProviderInstallation']>>['installation']

/** A made-up command-line agent: the adapter knows no other. Its questions and
 * answers have the public shape already.
 */
export const scripted: PaseoAgent = {
  id: brandString<AgentId>('scripted'), provider: 'scripted', label: 'Scripted', planningModeId: 'plan', suppliers: [],
  modes: [
    { id: 'default', level: 'ask-always', practice: 'asks-before-changes' },
    { id: 'fast', level: 'ask-beyond-workspace', practice: 'edits-unasked' },
  ],
  switchCategories: { quick: 'speed' }, pluginParts: [], mcpTransports: {}, commands: [],
  namesCommandDirectory: true, opensMentionsInLastTextOnly: false,
  commandDirectoryIn: ({ detail }) => (detail?.type === 'shell' ? detail.cwd : undefined),
  wideningIn: ({ input }) => input?.widening ?? {},
  callIn: ({ metadata }) => (typeof metadata?.toolUseId === 'string' ? metadata.toolUseId : undefined),
  searchScopeIn: ({ input }) => input?.scope as SearchScope | undefined,
  turnFailureCode: ({ code, isOwnAccount }) => {
    if (code === 'used-up') return 'usage-limit'
    if (code !== 'refused') return 'turn-failed'
    return isOwnAccount ? 'login-required' : 'key-refused'
  },
  unshownIn: ({ input }) => (input?.hidden ?? []) as Unshown[],
  commandIn: ({ input }) => (typeof input?.command === 'string' ? { text: input.command, rewritten: `sh ${input.command}` } : undefined),
  questionsIn: ({ input }) => input?.questions as Question[] | undefined,
  askedIn: ({ name, metadata }) => (
    name === 'ask' ? (metadata?.questions as readonly string[]).map(text => ({ text, answers: metadata?.answers as string[] })) : undefined
  ),
  answerInput: answers => ({ picked: answers.map(({ question, values }) => [question.id, ...values]) }),
}
/** Launches of Sessions that bring nothing. */
export const noLaunches = new PaseoLaunches(scripted, noResources, fakeRuntime(fakePaseo().client).runtime, () => {})
/** The key its provider registers under. */
export const scriptedKey = providerKey(scripted)

/** Host every catalog query uses. */
export const hostId = brandString<HostId>('host-1')

/** @param patch Fields that differ from a ready entry.
 * @returns The agent's snapshot entry.
 */
export function providerSnapshot(patch: Partial<ProviderSnapshot> = {}): ProviderSnapshot {
  return {
    provider: scripted.provider, status: 'ready', enabled: true, defaultModeId: 'plan',
    models: [
      { provider: scripted.provider, id: 'opus', label: 'Opus', isDefault: true },
      { provider: scripted.provider, id: 'sonnet', label: 'Sonnet', description: 'Fast' },
      { provider: scripted.provider, id: 'hidden', label: 'Hidden', isSelectable: false },
    ],
    modes: [
      { id: 'plan', label: 'Plan Mode' },
      { id: 'default', label: 'Always Ask', description: 'Ask first' },
    ],
    ...patch,
  }
}

/** When every {@link queuedItem} was sent. */
export const queuedAt = '2026-12-15T00:00:00.000Z'

/** @param id Id of a message.
 * @param patch Fields that differ from one the user sent, which waits for its turn.
 * @returns The message as the daemon's queue has it.
 */
export function queuedItem(id: string, patch: Partial<QueuedItem> = {}): QueuedItem {
  return { id, seq: 1, enqueuedAt: queuedAt, text: `words of ${id}`, sender: { kind: 'user' }, held: false, state: 'queued', ...patch }
}

/** @param patch Fields that differ from an idle agent.
 * @returns A daemon agent.
 */
export function agentSnapshot(patch: Partial<AgentSnapshot> = {}): AgentSnapshot {
  return {
    id: 'agent-1', provider: scripted.provider, cwd: '/work/project', model: 'opus', createdAt: '2026-12-15T00:00:00.000Z',
    updatedAt: '2026-12-15T00:00:01.000Z', lastUserMessageAt: null, status: 'idle',
    capabilities: {
      supportsStreaming: true, supportsSessionPersistence: true, supportsDynamicModes: true,
      supportsMcpServers: true, supportsReasoningStream: true, supportsToolInvocations: true,
    },
    currentModeId: 'default', availableModes: [{ id: 'default', label: 'Default' }, { id: 'fast', label: 'Fast' }, { id: 'plan', label: 'Plan' }], pendingPermissions: [], persistence: null, title: null, labels: {},
    ...patch,
  }
}

/** A row of the newest turn as a test states it; the fake numbers its source events. */
export interface TurnRow { readonly item: TimelinePage['entries'][number]['item'] }

/** @param rows The newest turn.
 * @returns The daemon's one-turn page for it.
 */
export function turnPage(rows: readonly TurnRow[]): TimelinePage {
  return {
    epoch: 'epoch-1', agent: null, hasOlder: false, staleCursor: false,
    entries: rows.map((row, index) => ({ ...row, timestamp: '2026-12-15T00:00:00.000Z', seqStart: index, seqEnd: index })),
    endCursor: rows.length === 0 ? null : { seq: rows.length - 1 },
  }
}

type AgentObserver = Parameters<ReturnType<PaseoClient['observeAgents']>['subscribe']>[0]
type TimelineObserver = Parameters<Observation['subscribe']>[0]

/** A daemon whose answers each test can change, with a record of every call. */
export function fakePaseo() {
  const state = {
    entries: [providerSnapshot()] as ProviderSnapshot[],
    /** What the daemon has once it has looked at the directory, when that is still to come. */
    loaded: undefined as ProviderSnapshot[] | undefined,
    installation: { inspection: { status: 'installed', version: '2.1.326' } } as Installation,
    inspectionError: null as string | null,
    acknowledged: true,
    queue: { items: [] as readonly QueuedItem[], held: false, isFailing: false, listeners: new Set<() => void>() },
    controls: [] as Controls,
    subagents: [] as Subagent[],
    subagentPages: new Map<string, SubagentPage>(),
    background: [] as BackgroundItem[],
    /** Sessions the agent made elsewhere. */
    recent: [] as RecentSession[],
    usage: [] as UsageReport[],
    controlsError: null as string | null,
    commands: [] as SlashCommand[],
    commandsError: null as string | null,
    snapshotFailure: undefined as Error | undefined,
    agents: [] as AgentSnapshot[],
    pageLimit: 200,
    workspace: { id: 'workspace-1' } as { id: string } | null,
    openError: null as { error: string; errorCode?: 'directory_not_found' } | null,
    // Creation and delivery receipts keyed like the daemon's: same key, same request.
    creations: new Map<string, { request: string; agent: AgentSnapshot }>(),
    deliveries: new Map<string, string>(),
    deliveryFailure: undefined as Error | undefined,
    // The newest whole turn per agent, as the daemon's timeline returns it.
    turns: new Map<string, readonly TurnRow[]>(),
    matches: { locations: [], nextCursor: null } as TimelineMatches,
    // A reader's window per agent: rows merged by the daemon and the last source event they cover.
    pages: new Map<string, { epoch: string; entries: TimelinePage['entries']; endSeq: number; hasOlder: boolean }>(),
  }
  const observers = new Set<AgentObserver>()
  const timelineObservers = new Set<TimelineObserver>()
  const eventObservers = new Set<TimelineObserver>()
  const releasedTimeline = vi.fn(async () => {})
  const releasedAgents = vi.fn(async () => {})
  const page = (cursor: string | undefined): AgentsPage => {
    const start = Number(cursor ?? 0)
    const end = start + state.pageLimit
    const hasMore = end < state.agents.length
    return {
      entries: state.agents.slice(start, end).map(agent => ({ agent })),
      pageInfo: { nextCursor: hasMore ? String(end) : null, hasMore },
    }
  }
  const listeners = new Set<Listener>()
  const released = vi.fn(async () => {})
  // The daemon stamps every read and push. Tests that reorder them pass their own stamps.
  let tick = 0
  const now = () => new Date(Date.UTC(2026, 11, 15) + ++tick).toISOString()
  const calls = {
    getDaemonConfig: vi.fn(async () => ({ requestId: 'test', config: { agentProfiles: Array<import('@getpaseo/protocol/messages').AgentProfile>() } })),
    applyAgentConfig: vi.fn(async () => null),
    getProvidersSnapshot: vi.fn(async (_options: { cwd?: string }) => {
      if (state.snapshotFailure) throw state.snapshotFailure
      return { entries: state.entries, generatedAt: now() }
    }),
    refreshProvidersSnapshot: vi.fn(async (_options: { cwd?: string; providers: [string] }) => ({ acknowledged: state.acknowledged })),
    inspectProviderInstallation: vi.fn(async (provider: string, _options: { refresh: true }) => ({
      provider, installation: state.installation, error: state.inspectionError,
    })),
    // Like the official client: the signal releases the interest, and releasing twice releases once.
    observeEvents: vi.fn((_events: ObservedEvent[], options: { signal: AbortSignal }) => {
      let releasing: Promise<void> | undefined
      const release = () => (releasing ??= released())
      options.signal.addEventListener('abort', () => { void release() }, { once: true })
      const subscribe = (observer: TimelineObserver) => {
        eventObservers.add(observer)
        return () => { eventObservers.delete(observer) }
      }
      return { ready: Promise.resolve(), release, subscribe }
    }),
    subscribe: vi.fn((listener: Listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    }),
  }
  const sessionCalls = {
    observeAgents: vi.fn((_query: AgentsQuery & { signal: AbortSignal }) => ({
      ready: Promise.resolve(page(undefined)),
      subscribe: (observer: AgentObserver) => {
        observers.add(observer)
        observer.snapshot()
        return () => { observers.delete(observer) }
      },
      release: releasedAgents,
    })),
    fetchAgents: vi.fn(async (query: AgentsQuery) => page(query.page.cursor)),
    fetchAgent: vi.fn(async (agentId: string) => {
      const agent = state.agents.find(candidate => candidate.id === agentId)
      return agent ? { agent } : null
    }),
    observeWorkspaces: vi.fn<PaseoClient['observeWorkspaces']>(() => ({
      ready: Promise.resolve({ entries: [] }), subscribe: () => () => {}, release: () => Promise.resolve(),
    })),
    getCheckoutDiff: vi.fn(async (cwd: string) => ({ requestId: 'diff', cwd, files: [], error: null })),
    openProject: vi.fn(async (_cwd: string) => ({
      workspace: state.workspace, error: state.openError?.error ?? null, errorCode: state.openError?.errorCode ?? null,
    })),
    // Without a page of its own the history is the newest turn, which delivery checks look at.
    listAgentTimelinePrompts: vi.fn(async () => ({ epoch: '', prompts: [], error: null })),
    fetchAgentTimeline: vi.fn(async (agentId: string, options: TimelineQuery) => {
      const page = state.pages.get(agentId)
      return {
        epoch: page?.epoch ?? 'epoch-1',
        agent: state.agents.find(candidate => candidate.id === agentId) ?? null,
        entries: page?.entries ?? turnPage(state.turns.get(agentId) ?? []).entries,
        endCursor: page && page.endSeq >= 0 ? { seq: page.endSeq } : null,
        hasOlder: page?.hasOlder ?? false,
        staleCursor: options.direction === 'before' && options.cursor.epoch !== (page?.epoch ?? 'epoch-1'),
      }
    }),
    searchAgentTimeline: vi.fn((_options: { agentId: string; query: string; cursor?: number }) => Promise.resolve(state.matches)),
    observeTimeline: vi.fn((_agentIds: [string], _options: { signal: AbortSignal }) => ({
      ready: Promise.resolve(),
      subscribe: (observer: TimelineObserver) => {
        timelineObservers.add(observer)
        observer.snapshot()
        return () => { timelineObservers.delete(observer) }
      },
      release: releasedTimeline,
    })),
    respondToPermissionAndWait: vi.fn(async (agentId: string, requestId: string, _response: unknown, _timeout: number) => {
      const agent = state.agents.find(candidate => candidate.id === agentId)
      if (agent) agent.pendingPermissions = agent.pendingPermissions.filter(request => request.id !== requestId)
      return {}
    }),
    cancelAgent: vi.fn(async (_agentId: string) => {}),
    invokePluginRpc: vi.fn(async (_pluginId: string, _method: string, _input: unknown): Promise<unknown> => ({})),
    observePluginRpc: vi.fn((_plugin: string, _method: string, _input: unknown, _options: { signal: AbortSignal }) => ({
      ready: Promise.resolve(),
      subscribe: vi.fn((_observer: TimelineObserver) => () => {}),
      release: vi.fn(() => Promise.resolve()),
    })),
    updateAgent: vi.fn(async (_agentId: string, _updates: { name: string }) => {}),
    archiveAgent: vi.fn(async (_agentId: string): Promise<unknown> => ({})),
    deleteAgent: vi.fn(async (agentId: string) => { state.agents = state.agents.filter(({ id }) => id !== agentId) }),
    unarchiveAgent: vi.fn(async (_agentId: string) => {}),
    clearAgentAttention: vi.fn(async (_agentId: string) => {}),
    detachAgent: vi.fn(async (_agentId: string) => {}),
    setAgentMetadata: vi.fn(async (agentId: string, patch: Parameters<PaseoClient['setAgentMetadata']>[1]) => {
      const agent = state.agents.find(candidate => candidate.id === agentId)
      const merged = Object.entries({ ...agent?.metadata, ...patch }).filter(([, value]) => value !== null)
      if (agent) agent.metadata = Object.fromEntries(merged)
    }),
    createAgent: vi.fn(async (request: CreateRequest) => {
      const { idempotencyKey, ...rest } = request
      const fingerprint = JSON.stringify(rest)
      const prior = state.creations.get(idempotencyKey)
      if (prior) {
        if (prior.request !== fingerprint) throw new Error('agent_request_key_conflict')
        return prior.agent
      }
      const agent = agentSnapshot({
        id: `agent-${String(state.creations.size + 1)}`, provider: request.provider, cwd: request.cwd, model: request.model,
        currentModeId: request.modeId, metadata: request.metadata,
      })
      state.creations.set(idempotencyKey, { request: fingerprint, agent })
      state.agents.push(agent)
      return agent
    }),
    sendAgentMessage: vi.fn(async (agentId: string, text: string, options: Pick<SendOptions, 'messageId' | 'attachments'> & Partial<SendOptions>): ReturnType<PaseoClient['sendAgentMessage']> => {
      if (state.deliveryFailure) throw state.deliveryFailure
      const key = `${agentId}:${options.messageId}`
      const prior = state.deliveries.get(key)
      if (prior !== undefined) {
        if (prior !== text) throw new Error('agent_request_key_conflict')
        return {}
      }
      state.deliveries.set(key, text)
      // A delivered message starts a turn that begins with it.
      const agent = state.agents.find(candidate => candidate.id === agentId)
      if (agent) agent.status = 'running'
      state.turns.set(agentId, [{ item: { type: 'user_message', text, messageId: options.messageId } }])
      return {}
    }),
  }
  const agentCalls = {
    listProviderSubagents: vi.fn(async (_agentId: string) => ({ subagents: state.subagents })),
    fetchProviderSubagentTimeline: vi.fn(async (_agentId: string, subagentId: string, _options: { direction: 'tail'; limit: number }) => {
      const page = state.subagentPages.get(subagentId)
      if (!page) throw new Error('Provider subagent not found')
      return page
    }),
    archiveProviderSubagents: vi.fn(async (_agentId: string, { subagentIds }: { subagentIds: string[] }) => ({
      archived: state.subagents.filter(({ id, status }) => subagentIds.includes(id) && status !== 'running'),
      skippedIds: state.subagents.filter(({ id, status }) => subagentIds.includes(id) && status === 'running').map(({ id }) => id),
    })),
    listAgentBackgroundWork: vi.fn(async (agentId: string) => {
      // As the daemon answers for an agent whose process reported nothing yet, or ended.
      if (!state.agents.find(({ id }) => id === agentId)?.backgroundWork) throw new Error('Background work inventory is unavailable')
      return state.background
    }),
    stopAgentBackgroundWork: vi.fn(async (_agentId: string, _item: BackgroundItem) => {}),
    // The other agent goes on in a Session of its own, whose first turn begins with the message.
    switchAgentProvider: vi.fn(async (agentId: string, options: Parameters<PaseoClient['switchAgentProvider']>[1]): ReturnType<PaseoClient['switchAgentProvider']> => {
      const { provider, model, modeId, text, messageId } = options
      const persistence = { provider, sessionId: `${provider}-session` }
      change(agentId, { provider, model, currentModeId: modeId, persistence, status: 'running' })
      state.turns.set(agentId, [{ item: { type: 'user_message', text, messageId } }])
      return {}
    }),
    agentQueue: vi.fn((_agentId: string) => ({
      getSnapshot: () => ({
        status: state.queue.isFailing ? 'error' as const : 'ready' as const, hasOlder: false, loadingOlder: false, error: null, pending: new Set<string>(),
        data: { items: state.queue.items, byId: new Map(state.queue.items.map(item => [item.id, item])), meta: { held: state.queue.held } },
      }),
      subscribe: (listener: () => void) => {
        state.queue.listeners.add(listener)
        return () => { state.queue.listeners.delete(listener) }
      },
    })),
    withdrawAgentQueueItem: vi.fn(async (_agentId: string, messageId: string): ReturnType<PaseoClient['withdrawAgentQueueItem']> => {
      const item = state.queue.items.find(({ id }) => id === messageId)
      if (!item) return { withdrawn: false, reason: 'not_found' }
      state.queue.items = state.queue.items.filter(other => other !== item)
      return { withdrawn: true, item }
    }),
    promoteAgentQueueItem: vi.fn(async (_agentId: string, messageId: string, _how: 'steer' | 'interrupt'): ReturnType<PaseoClient['promoteAgentQueueItem']> => (
      state.queue.items.some(({ id }) => id === messageId) ? { promoted: true, dispatchedIds: [messageId] } : { promoted: false, reason: 'not_found' }
    )),
    listAgentQueue: vi.fn(async (_agentId: string) => ({ items: state.queue.items, held: state.queue.held })),
    rewindAgent: vi.fn(async (_agentId: string, _messageId: string, _mode: 'conversation' | 'files' | 'both'): Promise<unknown> => ({})),
    getCheckoutStatus: vi.fn(async () => ({ isGit: true, error: null })),
    createPaseoWorktree: vi.fn(async () => ({ workspace: { workspaceDirectory: '/checkout' }, error: null })),
    buildAgentForkContext: vi.fn(async (_agentId: string, _options: { boundaryCursor?: { epoch: string; seq: number } }) => ({
      attachment: { type: 'text' as const, mimeType: 'text/plain' as const, text: '[User] earlier' },
    })),
    fetchRecentProviderSessions: vi.fn(async (_options: object) => ({ entries: state.recent })),
    importAgent: vi.fn(async (input: Parameters<PaseoClient['importAgent']>[0]) => {
      if (state.agents.some(({ persistence }) => persistence?.sessionId === input.providerHandleId)) {
        throw new Error(`Provider session is already imported: ${input.providerHandleId}`)
      }
      const agent = agentSnapshot({
        id: `imported-${input.providerHandleId}`, provider: input.providerId, cwd: input.cwd, currentModeId: 'fast',
        persistence: { provider: input.providerId, sessionId: input.providerHandleId }, labels: input.labels ?? {},
      })
      state.agents.push(agent)
      return agent
    }),
    listUsageReports: vi.fn(async (_options: { agentId: string }) => ({ reports: state.usage })),
    refreshAgent: vi.fn(async (_agentId: string): Promise<unknown> => ({})),
    setAgentMode: vi.fn(async (agentId: string, modeId: string): ReturnType<PaseoClient['setAgentMode']> => {
      change(agentId, { currentModeId: modeId })
      return undefined
    }),
    setAgentModel: vi.fn(async (agentId: string, modelId: string) => { change(agentId, { model: modelId }) }),
    setAgentThinkingOption: vi.fn(async (agentId: string, id: string) => { change(agentId, { effectiveThinkingOptionId: id }) }),
    setAgentOptions: vi.fn(async (agentId: string, patch: Record<string, string | boolean>) => {
      change(agentId, { options: { ...state.agents.find(agent => agent.id === agentId)?.options, ...patch } })
    }),
    listProviderModes: vi.fn(async (_provider: string, _options: { cwd?: string }): Promise<unknown> => {
      state.entries = state.loaded ?? state.entries
      return {}
    }),
    listProviderControls: vi.fn(async (_draft: Draft) => ({ controls: state.controls, options: {}, error: state.controlsError })),
    listCommands: vi.fn(async (_options: { agentId: string; draftConfig?: Draft }) => (
      { commands: state.commands, error: state.commandsError }
    )),
  }
  const change = (agentId: string, patch: Partial<AgentSnapshot>) => {
    Object.assign(state.agents.find(agent => agent.id === agentId) ?? {}, patch)
  }
  const client: PaseoClient = { ...calls, ...sessionCalls, ...agentCalls }
  /** @param entries ProviderSnapshot pushed for a directory, or the global one.
   * @param generatedAt When the daemon produced it, defaulting to now.
   */
  const push = (entries: ProviderSnapshot[], cwd?: string, generatedAt = now()) => {
    for (const listener of listeners) {
      listener({ type: 'providers_snapshot_update', payload: { entries, generatedAt, ...(cwd === undefined ? {} : { cwd }) } })
    }
  }
  /** @param message Event the daemon pushes to whoever asked for its kind. */
  const announce = (message: Parameters<TimelineObserver['update']>[0]) => {
    for (const observer of eventObservers) observer.update(message)
  }
  /** @param payload Directory change delivered to every agent subscription. */
  const publish = (payload: Extract<Parameters<AgentObserver['update']>[0], { type: 'agent_update' }>['payload']) => {
    for (const observer of observers) observer.update({ type: 'agent_update', payload })
  }
  /** @param message Timeline change delivered to every timeline subscription. */
  const stream = (message: Parameters<TimelineObserver['update']>[0]) => {
    for (const observer of timelineObservers) observer.update(message)
  }
  /** @param error Failure of every timeline subscription. */
  const failTimeline = (error: unknown) => {
    for (const observer of timelineObservers) observer.error(error)
  }
  return {
    client, calls: { ...calls, ...sessionCalls, ...agentCalls }, state, push, announce, listeners, released,
    observers,
    releasedAgents, publish, now,
    timelineObservers, releasedTimeline, stream, failTimeline,
  }
}

/** A runtime that hands out leases on demand and records every probe report. */
export function fakeRuntime(client: PaseoClient) {
  const probes: [string, number, 'start' | 'finish'][] = []
  const leases: { lost: AbortController; released: number; generation: number }[] = []
  const buffered = new UpdateBuffer<Health>()
  let latest: Health = { state: 'idle' }
  const health = {
    push: (change: Health) => {
      latest = change
      buffered.push(change)
    },
  }
  const failures: unknown[] = []
  // Leases share one connection, and its generation, until a test aborts its `lost`.
  // The first one was made before anything a test tells of.
  let connection = { generation: 0, connectedAt: 0, lost: new AbortController() }
  connection.lost.abort()
  const acquire = vi.fn(async (signal: AbortSignal): Promise<Lease<PaseoClient>> => {
    signal.throwIfAborted()
    const failure = failures.shift()
    if (failure) throw failure
    if (connection.lost.signal.aborted) {
      const connectedAt = connection.generation === 0 ? 0 : Date.now()
      connection = { generation: connection.generation + 1, connectedAt, lost: new AbortController() }
    }
    const record = { lost: connection.lost, released: 0, generation: connection.generation }
    leases.push(record)
    const { generation, connectedAt } = connection
    return { generation, serverId: 'srv', connectedAt, client, lost: record.lost.signal, release: () => { record.released++ } }
  })
  const runtime: Runtime<PaseoClient> = {
    placeCommand: () => {},
    setConnections: () => Promise.resolve(),
    countWorking: () => Promise.resolve(0),
    installationId: 'installation-1',
    acquire,
    observe: (signal: AbortSignal) => buffered.drain(signal),
    get health() { return latest },
    claim: vi.fn(),
    recordProbe: (key, leaseGeneration, phase) => { probes.push([key, leaseGeneration, phase]) },
    inspect: vi.fn(), freeze: vi.fn(), thaw: vi.fn(), stop: vi.fn(),
  }
  return { runtime, acquire, probes, leases, health, failures }
}

/** @param iterator Stream under test.
 * @returns The next value, failing the test if the stream ended.
 */
export async function next<T>(iterator: AsyncIterator<T>): Promise<T> {
  const result = await iterator.next()
  if (result.done) throw new Error('stream ended')
  return result.value
}
