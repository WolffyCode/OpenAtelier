/** One chat's view of native backend data. */
import type {
  AgentMessageReceipt, AgentPermissionRequest, AgentSnapshotPayload, AgentStreamEvent, Backend, Bootstrap,
  FetchAgentTimelineCursor, FetchAgentTimelinePayload, PermissionDecision, PermissionResult, Provider, PublicError,
} from '@openatelier/contracts-backend'

/** A reload must verify all three identifiers before observing the agent. */
export type ChatTarget = { instanceId: string; workspaceId: string; agentId: string }

/** A displayed projection retains native items, source intervals and its first anchor. */
export type ChatRow = FetchAgentTimelinePayload['entries'][number] & { id: string }

/** Stable between notifications. Treat nested backend values as read-only. */
export type ChatState = Readonly<{
  connection: Bootstrap['status']
  bootstrap: Bootstrap | null
  provider: Provider | null
  target: ChatTarget | null
  agent: AgentSnapshotPayload | null
  draft: string
  rows: readonly ChatRow[]
  cursor: FetchAgentTimelineCursor | null
  syncing: boolean
  running: boolean
  stopping: boolean
  sending: boolean
  canSend: boolean
  canStop: boolean
  pending: { messageId: string; text: string; unconfirmed: boolean } | null
  receipt: AgentMessageReceipt | null
  turn: Extract<AgentStreamEvent, { type: 'turn_started' | 'turn_completed' | 'turn_canceled' | 'turn_failed' }> | null
  permissions: readonly { request: AgentPermissionRequest; supported: boolean; responding: boolean }[]
  permissionResult: PermissionResult | null
  error: PublicError | null
  unsupported: string | null
}>

/** Each instance owns one observation. Commands publish failures in the snapshot. */
export interface ChatModel {
  getSnapshot(): ChatState
  subscribe(listener: () => void): () => void
  /** Report the current handshake failure before binding or after the previous connection ends. */
  reportConnectionFailure(error: PublicError): void
  /** Bootstrap a shared connection and, for a saved target, verify and start observing it. */
  connect(backend: Backend, ended?: AbortSignal): Promise<void>
  setProvider(provider: Provider): void
  setDraft(text: string): void
  /** Submit the current draft once. The receipt does not end a turn. */
  send(): Promise<void>
  stop(): Promise<void>
  respond(requestId: string, decision: PermissionDecision): Promise<void>
  /** Recheck the same target without replaying any command. */
  refresh(): Promise<void>
  /** Recheck the current catalog without replacing the observation, receipts or pending command. */
  refreshProviders(): Promise<void>
  /** Release only this observation. */
  dispose(): Promise<void>
}
