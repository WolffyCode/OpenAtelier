/** The part of the official daemon client this provider calls, narrowed so tests can stand in without the SDK. */
import type { createHostClient } from '@getpaseo/client/node'
import type { SessionOutboundMessage } from '@getpaseo/protocol/messages'

type Official = ReturnType<typeof createHostClient>
type Result<K extends keyof Official> = Official[K] extends (...args: never[]) => Promise<infer T> ? T : never
type Listener = Parameters<Official['subscribe']>[0]

/** One provider entry in a daemon snapshot. */
export type Snapshot = Result<'getProvidersSnapshot'>['entries'][number]

/** A daemon agent as the directory and the creation call return it. */
export type AgentSnapshot = Result<'createAgent'>

/** One page of the daemon's agent directory. */
export interface AgentsPage {
  readonly entries: readonly { readonly agent: AgentSnapshot }[]
  readonly pageInfo: { readonly hasMore: boolean; readonly nextCursor: string | null }
}

/** Directory filter shared by the subscription and its follow-up pages. */
export interface AgentsQuery {
  filter: { includeArchived: true }
  page: { limit: number; cursor?: string }
}

/** Creation fields this provider sets. Everything else keeps the daemon's defaults. */
export interface CreateRequest {
  provider: 'claude'
  cwd: string
  workspaceId: string
  model?: string
  modeId: string
  idempotencyKey: string
  metadata: Record<string, string>
}

type Opened = Result<'openProject'>

/** What creation reads after opening a directory. */
export interface OpenedProject {
  readonly workspace: Pick<NonNullable<Opened['workspace']>, 'id'> | null
  readonly error: Opened['error']
  readonly errorCode?: Opened['errorCode']
}

/** The newest whole turn of an agent's history. */
export interface LatestTurn {
  readonly entries: readonly { readonly item: Result<'fetchAgentTimeline'>['entries'][number]['item'] }[]
}

/** Calls this provider makes. The official client satisfies it structurally. */
export interface PaseoClient {
  getProvidersSnapshot(options: { cwd?: string }): Promise<{ readonly entries: readonly Snapshot[]; readonly generatedAt: string }>
  refreshProvidersSnapshot(options: { cwd?: string; providers: ['claude'] }): Promise<{ readonly acknowledged: boolean }>
  inspectProviderInstallation(provider: 'claude', options: { refresh: true }): Promise<
    Pick<Result<'inspectProviderInstallation'>, 'provider' | 'installation' | 'error'>
  >
  getProviderDiagnostic(provider: 'claude'): Promise<{ readonly diagnostic: string }>
  observeEvents(events: ['providers_snapshot_update'], options: { signal: AbortSignal }): {
    readonly ready: Promise<unknown>
    release(): Promise<void>
  }
  subscribe(listener: Listener): () => void
  observeAgents(query: AgentsQuery & { signal: AbortSignal }): {
    readonly ready: Promise<AgentsPage>
    subscribe(observer: { snapshot(): void; update(message: SessionOutboundMessage): void }): () => void
    release(): Promise<void>
  }
  fetchAgents(query: AgentsQuery): Promise<AgentsPage>
  fetchAgent(agentId: string): Promise<{ readonly agent: AgentSnapshot } | null>
  openProject(cwd: string): Promise<OpenedProject>
  fetchAgentTimeline(agentId: string, options: { direction: 'tail'; limit: 1; wholeTurns: true }): Promise<LatestTurn>
  createAgent(request: CreateRequest): Promise<AgentSnapshot>
  sendAgentMessage(agentId: string, text: string, options: { messageId: string; activeTurnBehavior: 'interrupt' }): Promise<unknown>
}
