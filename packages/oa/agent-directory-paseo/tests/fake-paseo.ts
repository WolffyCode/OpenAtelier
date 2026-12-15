/** Structural doubles at the official client and runtime boundaries. They prove mapping and ordering, not a released daemon. */
import { vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { HostId } from '@openatelier/agent-contracts/public'
import type { Health } from '@openatelier/agent-contracts/host'
import type { Lease, Runtime } from '@openatelier/paseo-runtime'
import type { AgentSnapshot, AgentsPage, AgentsQuery, CreateRequest, LatestTurn, PaseoClient, Snapshot } from '../src/client.ts'
import { UpdateBuffer } from '../src/update-buffer.ts'

type Listener = Parameters<PaseoClient['subscribe']>[0]
type Installation = Awaited<ReturnType<PaseoClient['inspectProviderInstallation']>>['installation']

/** Host every catalog query uses. */
export const hostId = brandString<HostId>('host-1')

/** @param patch Fields that differ from a ready Claude entry.
 * @returns A Claude snapshot entry.
 */
export function claudeSnapshot(patch: Partial<Snapshot> = {}): Snapshot {
  return {
    provider: 'claude', status: 'ready', enabled: true, defaultModeId: 'plan',
    models: [
      { provider: 'claude', id: 'opus', label: 'Opus', isDefault: true },
      { provider: 'claude', id: 'sonnet', label: 'Sonnet', description: 'Fast' },
      { provider: 'claude', id: 'hidden', label: 'Hidden', isSelectable: false },
    ],
    modes: [
      { id: 'plan', label: 'Plan Mode' },
      { id: 'default', label: 'Always Ask', description: 'Ask first' },
    ],
    ...patch,
  }
}

/** @param patch Fields that differ from an idle Claude agent.
 * @returns A daemon agent.
 */
export function agentSnapshot(patch: Partial<AgentSnapshot> = {}): AgentSnapshot {
  return {
    id: 'agent-1', provider: 'claude', cwd: '/work/project', model: 'opus', createdAt: '2026-12-15T00:00:00.000Z',
    updatedAt: '2026-12-15T00:00:01.000Z', lastUserMessageAt: null, status: 'idle',
    capabilities: {
      supportsStreaming: true, supportsSessionPersistence: true, supportsDynamicModes: true,
      supportsMcpServers: true, supportsReasoningStream: true, supportsToolInvocations: true,
    },
    currentModeId: 'default', availableModes: [], pendingPermissions: [], persistence: null, title: null, labels: {},
    ...patch,
  }
}

type AgentObserver = Parameters<ReturnType<PaseoClient['observeAgents']>['subscribe']>[0]

/** A daemon whose answers each test can change, with a record of every call. */
export function fakePaseo() {
  const state = {
    entries: [claudeSnapshot()] as Snapshot[],
    installation: { inspection: { status: 'installed', version: '2.1.326' } } as Installation,
    inspectionError: null as string | null,
    diagnostic: 'Claude Code\n  Binary: claude\n  Auth: {"loggedIn": true, "authMethod": "claude.ai"}',
    acknowledged: true,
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
    turns: new Map<string, LatestTurn['entries']>(),
  }
  const observers = new Set<AgentObserver>()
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
  const calls = {
    getProvidersSnapshot: vi.fn(async (_options: { cwd?: string }) => {
      if (state.snapshotFailure) throw state.snapshotFailure
      return { entries: state.entries }
    }),
    refreshProvidersSnapshot: vi.fn(async (_options: { cwd?: string; providers: ['claude'] }) => ({ acknowledged: state.acknowledged })),
    inspectProviderInstallation: vi.fn(async () => ({
      provider: 'claude', installation: state.installation, error: state.inspectionError,
    })),
    getProviderDiagnostic: vi.fn(async () => ({ diagnostic: state.diagnostic })),
    observeEvents: vi.fn(() => ({ ready: Promise.resolve(), release: released })),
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
    openProject: vi.fn(async (_cwd: string) => ({
      workspace: state.workspace, error: state.openError?.error ?? null, errorCode: state.openError?.errorCode ?? null,
    })),
    fetchAgentTimeline: vi.fn(async (agentId: string, _options: { direction: 'tail'; limit: 1; wholeTurns: true }) => ({
      entries: state.turns.get(agentId) ?? [],
    })),
    createAgent: vi.fn(async (request: CreateRequest) => {
      const { idempotencyKey, ...rest } = request
      const fingerprint = JSON.stringify(rest)
      const prior = state.creations.get(idempotencyKey)
      if (prior) {
        if (prior.request !== fingerprint) throw new Error('agent_request_key_conflict')
        return prior.agent
      }
      const agent = agentSnapshot({
        id: `agent-${String(state.creations.size + 1)}`, cwd: request.cwd, model: request.model ?? null,
        currentModeId: request.modeId, metadata: request.metadata,
      })
      state.creations.set(idempotencyKey, { request: fingerprint, agent })
      state.agents.push(agent)
      return agent
    }),
    sendAgentMessage: vi.fn(async (agentId: string, text: string, options: { messageId: string }) => {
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
  const client: PaseoClient = { ...calls, ...sessionCalls }
  /** @param entries Snapshot pushed for a directory. */
  const push = (entries: Snapshot[], cwd?: string) => {
    for (const listener of listeners) {
      listener({ type: 'providers_snapshot_update', payload: { entries, generatedAt: 'now', ...(cwd === undefined ? {} : { cwd }) } })
    }
  }
  /** @param payload Directory change delivered to every agent subscription. */
  const publish = (payload: Extract<Parameters<AgentObserver['update']>[0], { type: 'agent_update' }>['payload']) => {
    for (const observer of observers) observer.update({ type: 'agent_update', payload })
  }
  return { client, calls: { ...calls, ...sessionCalls }, state, push, listeners, released, observers, releasedAgents, publish }
}

/** A runtime that hands out leases on demand and records every probe report. */
export function fakeRuntime(client: PaseoClient) {
  const probes: [string, number, 'start' | 'finish'][] = []
  const leases: { lost: AbortController; released: number; generation: number }[] = []
  const health = new UpdateBuffer<Health>()
  const failures: unknown[] = []
  let generation = 0
  const acquire = vi.fn(async (signal: AbortSignal): Promise<Lease<PaseoClient>> => {
    signal.throwIfAborted()
    const failure = failures.shift()
    if (failure) throw failure
    const record = { lost: new AbortController(), released: 0, generation: ++generation }
    leases.push(record)
    return { generation: record.generation, client, lost: record.lost.signal, release: () => { record.released++ } }
  })
  const runtime: Runtime<PaseoClient> = {
    installationId: 'installation-1',
    acquire,
    observe: (signal: AbortSignal) => health.drain(signal),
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
