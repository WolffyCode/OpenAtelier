/** The part of the official daemon client this provider calls, narrowed so tests can stand in without the SDK. */
import type { NativeAttachment } from '@openatelier/agent-contracts'
import type { createHostClient } from '@getpaseo/client/node'
import type { AgentPermissionResponse, JsonValue } from '@getpaseo/protocol/agent-types'
import type { SessionOutboundMessage } from '@getpaseo/protocol/messages'

type Official = ReturnType<typeof createHostClient>
type Result<K extends keyof Official> = Official[K] extends (...args: never[]) => Promise<infer T> ? T : never
type Listener = Parameters<Official['subscribe']>[0]

/** One provider entry in a daemon snapshot. */
export type ProviderSnapshot = Result<'getProvidersSnapshot'>['entries'][number]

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
  provider: string
  cwd: string
  workspaceId: string
  model: string
  modeId: string
  thinkingOptionId?: string
  idempotencyKey: string
  metadata: Record<string, JsonValue>
  providerOptions?: Record<string, string | boolean>
}

type Opened = Result<'openProject'>

/** What creation reads after opening a directory. */
export interface OpenedProject {
  readonly workspace: Pick<NonNullable<Opened['workspace']>, 'id'> | null
  readonly error: Opened['error']
  readonly errorCode?: Opened['errorCode']
}

type Page = Result<'fetchAgentTimeline'>

/** One row of a timeline page, already merged by the daemon from its source events. */
export type TimelineEntry = Pick<Page['entries'][number], 'item' | 'turnId' | 'timestamp' | 'seqStart' | 'seqEnd' | 'turnMetrics'>

/** The whole turns asked for: the newest ones, or those right before a row. */
export type TimelineQuery = { limit: number; wholeTurns: true }
  & ({ direction: 'tail' } | { direction: 'before'; cursor: { epoch: string; seq: number } })

/** Whole turns of an agent's history and the agent as the daemon held it then. */
export interface TimelinePage {
  readonly epoch: string
  readonly agent: AgentSnapshot | null
  readonly entries: readonly TimelineEntry[]
  readonly endCursor: Pick<NonNullable<Page['endCursor']>, 'seq'> | null
  readonly hasOlder: boolean
  /** The cursor asked about belongs to history that was replaced, so the page is the newest one instead. */
  readonly staleCursor: boolean
}

type Found = Result<'searchAgentTimeline'>

/** Messages that contain a text, by the last source event of each. */
export type TimelineMatches = Pick<Found, 'nextCursor'> & { readonly locations: readonly Pick<Found['locations'][number], 'seq' | 'role'>[] }

/** Changes of the kind asked for, such as those of one agent's timeline or of a plugin's subscription, delivered after the
 * subscription is ready. */
export interface Observation {
  readonly ready: Promise<unknown>
  subscribe(observer: { snapshot(): void; update(message: SessionOutboundMessage): void; error(error: unknown): void }): () => void
  release(): Promise<void>
}

/** A message in an agent's queue, from the user or from another part of the daemon. */
export type QueuedItem = Result<'listAgentQueue'>['items'][number]

/** What became of a message: absent when the agent took it. */
export interface Delivered { readonly deliveryStatus?: 'queued' }

/** An agent's queue as the daemon's client keeps it. */
export type QueueStore = Pick<ReturnType<Official['agentQueue']>, 'getSnapshot' | 'subscribe'>

/** The switches an agent describes for the model it runs. */
export type Controls = NonNullable<AgentSnapshot['controls']>

/** A command as the agent reports it. */
export type SlashCommand = Pick<Awaited<ReturnType<Official['listCommands']>>['commands'][number], 'name' | 'description' | 'argumentHint' | 'kind'>

/** A Session that was not created yet. */
export interface Draft { provider: string; cwd: string; model?: string }

/** Something the daemon pushes only to those who ask for it. */
export type ObservedEvent = 'providers_snapshot_update' | 'agent.provider_subagents.update' | 'agent.background_work.update'

/** A subagent as the daemon lists it. */
export type Subagent = Pick<
  Result<'listProviderSubagents'>['subagents'][number],
  'id' | 'parentSubagentId' | 'title' | 'subtitle' | 'description' | 'status' | 'createdAt' | 'updatedAt' | 'toolCallId'
>

/** A command an agent left running. */
export type BackgroundItem = Result<'listAgentBackgroundWork'>[number]

type SubagentTimeline = Result<'fetchProviderSubagentTimeline'>

/** The newest rows of a subagent's conversation. */
export type SubagentPage = Pick<SubagentTimeline, 'epoch' | 'rows'> & {
  readonly window: Pick<SubagentTimeline['window'], 'maxSeq'>
  readonly descriptor?: Pick<Subagent, 'id' | 'status' | 'updatedAt'> | null | undefined
}

/** An earlier conversation as the daemon hands it to another agent. */
export interface ConversationText {
  type: 'text'
  mimeType: 'text/plain'
  contextKind?: string | undefined
  title?: string | null | undefined
  text: string
}

/** A Session an agent made elsewhere. */
export type RecentSession = Pick<
  Result<'fetchRecentProviderSessions'>['entries'][number], 'providerHandleId' | 'cwd' | 'title' | 'firstPromptPreview' | 'lastActivityAt'
>

/** How much of an account's allowances is used. */
export type UsageReport = Pick<Result<'listUsageReports'>['reports'][number], 'report'>

/** Calls this provider makes. The official client satisfies it structurally. */
export interface PaseoClient {
  /** Sends bytes to the private upload store. */
  searchForge?: Official['searchForge']
  uploadFile?: Official['uploadFile']
  getDaemonConfig: import('./profiles.ts').ProfileClient['getDaemonConfig']
  applyAgentConfig: Official['applyAgentConfig']
  getProvidersSnapshot(options: { cwd?: string }): Promise<{ readonly entries: readonly ProviderSnapshot[]; readonly generatedAt: string }>
  refreshProvidersSnapshot(options: { cwd?: string; providers: [string] }): Promise<{ readonly acknowledged: boolean }>
  inspectProviderInstallation(provider: string, options: { refresh: true }): Promise<
    Pick<Result<'inspectProviderInstallation'>, 'provider' | 'installation' | 'error'>
  >
  observeEvents(events: ObservedEvent[], options: { signal: AbortSignal }): Observation
  subscribe(listener: Listener): () => void
  observeAgents(query: AgentsQuery & { signal: AbortSignal }): {
    readonly ready: Promise<AgentsPage>
    subscribe(observer: { snapshot(): void; update(message: SessionOutboundMessage): void }): () => void
    release(): Promise<void>
  }
  fetchAgents(query: AgentsQuery): Promise<AgentsPage>
  fetchAgent(agentId: string): Promise<{ readonly agent: AgentSnapshot } | null>
  observeWorkspaces(options: { filter: { cwd: string }; signal: AbortSignal }): {
    readonly ready: Promise<{ entries: readonly Pick<Result<'fetchWorkspaces'>['entries'][number], 'id' | 'diffStat'>[] }>
    subscribe(observer: { snapshot(): void; update(message: SessionOutboundMessage): void; error(error: unknown): void }): () => void
    release(): Promise<void>
  }
  getCheckoutDiff(cwd: string, compare: { mode: 'uncommitted' }): Promise<Result<'getCheckoutDiff'>>
  openProject(cwd: string): Promise<OpenedProject>
  listAgentTimelinePrompts(agentId: string): Promise<Pick<Result<'listAgentTimelinePrompts'>, 'epoch' | 'prompts' | 'error'>>
  fetchAgentTimeline(agentId: string, options: TimelineQuery): Promise<TimelinePage>
  searchAgentTimeline(options: { agentId: string; query: string; cursor?: number }): Promise<TimelineMatches>
  observeTimeline(agentIds: [string], options: { signal: AbortSignal }): Observation
  createAgent(request: CreateRequest): Promise<AgentSnapshot>
  sendAgentMessage(agentId: string, text: string, options: {
    messageId: string
    activeTurnBehavior: 'steer' | 'queue' | 'interrupt'
    images?: { data: string; mimeType: string }[]
    attachments?: (ConversationText | NativeAttachment)[]
  }): Promise<Delivered>
  /**
   * Has the same agent go on with another provider, which gets the end of the conversation as text and then the message. The new
   * process starts before the old one goes. Refused while a turn runs unless it is to wait. A failure after the move leaves it
   * moved.
   */
  switchAgentProvider(agentId: string, options: {
    provider: string
    model: string
    modeId: string
    thinkingOptionId?: string
    providerOptions?: Record<string, string | boolean>
    text: string
    messageId: string
    images?: { data: string; mimeType: string }[]
    attachments?: (ConversationText | NativeAttachment)[]
    activeTurnBehavior?: 'queue'
  }): Promise<Delivered>
  /** Kept current while it has a listener. */
  agentQueue(agentId: string): QueueStore
  withdrawAgentQueueItem(agentId: string, messageId: string): Promise<Result<'withdrawAgentQueueItem'>>
  /** Sends a waiting message now with all before it. Answers once the first of them were handed over. */
  promoteAgentQueueItem(agentId: string, messageId: string, how: 'steer' | 'interrupt'): Promise<Result<'promoteAgentQueueItem'>>
  listAgentQueue(agentId: string): Promise<{ readonly items: readonly QueuedItem[]; readonly held: boolean }>
  /** Closes the agent's process and opens it again from its history. */
  refreshAgent(agentId: string): Promise<unknown>
  /** Answers with a notice when the turn that runs goes on in the mode before. */
  setAgentMode(agentId: string, modeId: string): Promise<{ readonly message: string } | null | void>
  setAgentModel(agentId: string, modelId: string): Promise<void>
  setAgentThinkingOption(agentId: string, thinkingOptionId: string): Promise<unknown>
  setAgentOptions(agentId: string, patch: Record<string, string | boolean>): Promise<unknown>
  /** Answers once the daemon has looked at the directory. */
  listProviderModes(provider: string, options: { cwd?: string }): Promise<unknown>
  listProviderControls(draft: Draft): Promise<Pick<Result<'listProviderControls'>, 'controls' | 'options' | 'error'>>
  listCommands(options: { agentId: string; draftConfig?: Draft }): Promise<{
    readonly commands: readonly SlashCommand[]
    readonly error: string | null
  }>
  respondToPermissionAndWait(agentId: string, requestId: string, response: AgentPermissionResponse, timeout: number): Promise<unknown>
  cancelAgent(agentId: string): Promise<void>
  invokePluginRpc(pluginId: string, method: string, input: unknown): Promise<unknown>
  /** `plugin.rpc.closed` comes as an update when the daemon ends the subscription itself. */
  observePluginRpc(pluginId: string, method: string, input: unknown, options: { signal: AbortSignal }): Observation
  updateAgent(agentId: string, updates: { name: string }): Promise<void>
  archiveAgent(agentId: string): Promise<unknown>
  /** Closes the agent and removes it with its history in the daemon. */
  deleteAgent(agentId: string): Promise<void>
  unarchiveAgent(agentId: string): Promise<void>
  clearAgentAttention(agentId: string): Promise<void>
  listProviderSubagents(agentId: string): Promise<{ readonly subagents: readonly Subagent[] }>
  fetchProviderSubagentTimeline(agentId: string, subagentId: string, options: { direction: 'tail'; limit: number }): Promise<SubagentPage>
  /** Takes an agent out from under the one that opened it, which goes on being told of it no more. It works on. */
  detachAgent(agentId: string): Promise<void>
  archiveProviderSubagents(agentId: string, options: { subagentIds: string[] }): Promise<{
    readonly archived: readonly unknown[]
    /** Those that still run. */
    readonly skippedIds: readonly string[]
  }>
  listAgentBackgroundWork(agentId: string): Promise<BackgroundItem[]>
  stopAgentBackgroundWork(agentId: string, item: BackgroundItem): Promise<void>
  /** Takes the user message back, with what came after it, or restores the files as they were then. */
  rewindAgent(agentId: string, messageId: string, mode: 'conversation' | 'files' | 'both'): Promise<unknown>
  getCheckoutStatus(cwd: string): Promise<{ isGit: boolean; error: { message: string } | null }>
  createPaseoWorktree(input: { cwd: string }): Promise<{
    workspace: { workspaceDirectory?: string | undefined } | null
    error: string | null
  }>
  /** An agent's conversation as text for another one, up to the last source event of a row. */
  buildAgentForkContext(agentId: string, options: {
    boundaryCursor?: { epoch: string; seq: number }
    boundaryMessageId?: string
  }): Promise<{
    readonly attachment: ConversationText | null
  }>
  fetchRecentProviderSessions(options: { cwd?: string; providers: string[]; limit: number }): Promise<{
    readonly entries: readonly RecentSession[]
  }>
  importAgent(input: {
    providerId: string
    providerHandleId: string
    cwd: string
    workspaceId: string
    labels?: Record<string, string>
  }): Promise<AgentSnapshot>
  listUsageReports(options: { agentId: string }): Promise<{ readonly reports: readonly UsageReport[] }>
  /** `null` removes a key. */
  setAgentMetadata(agentId: string, patch: Record<string, JsonValue>): Promise<unknown>
}
