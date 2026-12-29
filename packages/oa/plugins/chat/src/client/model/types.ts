import type {
  AgentMessageReceipt, AgentPermissionRequest, AgentPermissionResponse, AgentSnapshotPayload, AgentStreamEvent,
  AgentStreamMessage, Args, Backend, Bootstrap, FetchAgentTimelineCursor, FetchAgentTimelinePayload, methods,
  ProviderSnapshot, RemoteError, Result, SessionOutboundMessage, TabRecord, TimelineItem,
} from '@openatelier/contracts-backend'

export type ChatTarget = NonNullable<TabRecord['target']>
export type Draft = {
  draftId?: string
  text?: string
  provider?: string
  pending?: string
  unsent?: string
  failure?: Pick<RemoteError, 'name' | 'code'>
}
export type CreateInput = Args<typeof methods.create>[0]
export type PermissionResult = Result<typeof methods.respond>

export interface SessionState {
  connection: Bootstrap['status']
  bootstrap: Bootstrap | null
  target: ChatTarget | null
  agent: AgentSnapshotPayload | null
  error: RemoteError | null
}
export type LiveItem = AgentStreamMessage | Extract<SessionOutboundMessage, { type: 'agent.timeline.rewind' }>
export interface TimelineState {
  pages: readonly FetchAgentTimelinePayload[]
  live: readonly LiveItem[]
  cursor: FetchAgentTimelineCursor | null
  syncing: boolean
  error: RemoteError | null
  running: boolean
  turn: AgentStreamEvent | null
  turnId?: string
  older: { loading: boolean; error: RemoteError | null }
}
export interface RequestsState {
  pending: readonly AgentPermissionRequest[]
  submitting: Readonly<Record<string, true>>
  failures: Readonly<Record<string, RemoteError>>
  result: PermissionResult | null
}
export interface ComposerState {
  draftId: string
  text: string
  attachments: readonly NonNullable<CreateInput['attachments']>[number][]
  pending: string | null
  sending: boolean
  stopping: boolean
  stopError: RemoteError | null
  unsent: string | null
  receipt: AgentMessageReceipt | null
  error: RemoteError | null
}
export interface ChoicesState {
  providers: ProviderSnapshot | null
  draft: Partial<CreateInput>
  error: RemoteError | null
}
export interface ChatState {
  readonly session: SessionState
  readonly timeline: TimelineState
  readonly requests: RequestsState
  readonly composer: ComposerState
  readonly choices: ChoicesState
}
export interface ChatCommands {
  session: { refresh(): Promise<void> }
  timeline: { loadOlder(): Promise<void> }
  requests: { respond(requestId: string, response: AgentPermissionResponse): Promise<void> }
  composer: {
    setText(text: string): void
    send(behavior?: 'steer' | 'interrupt' | 'queue'): Promise<void>
    stop(): Promise<void>
    restoreUnsent(): void
    retryInitial(): Promise<void>
    dismissNotice(): void
  }
  choices: { setProvider(provider: string): void; refreshProviders(): Promise<void> }
}
export interface Part<State, Commands> {
  readonly initial: State
  start(host: PartHost<State>): PartHandle<Commands>
}
export interface PartHost<State> {
  read(): ChatState
  write(change: Partial<State>): void
  backend(): Backend | undefined
}
export interface PartHandle<Commands> {
  readonly commands: Commands
  receive?(item: TimelineItem): void
  snapshot?(agent: AgentSnapshotPayload): void
  sent?(): void
  connected?(): void | Promise<void>
  restore?(draft: Draft): void
  refreshing?(): void
  disconnected?(error: RemoteError): void
  dispose?(): void
}
export type ChatPart<K extends keyof ChatState> = Part<ChatState[K], ChatCommands[K]>
export interface ChatModel {
  readonly commands: ChatCommands
  getSnapshot(): ChatState
  subscribe(listener: () => void): () => void
  reconcile(draft: Draft, target?: ChatTarget): void
  reportConnectionFailure(error: RemoteError): void
  connect(backend: Backend, ended?: AbortSignal): Promise<void>
  dispose(): Promise<void>
}
