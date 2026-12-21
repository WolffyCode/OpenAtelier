/**
 * Agent catalog, Session index and conversation types shared by Host and browser.
 * @module @openatelier/agent-contracts/public
 */
import type { Branded } from '@deepseek-ai/dsh-brand'
import type * as ACP from '@agentclientprotocol/sdk'
import type { OaSessionId } from './ids.ts'

/** Identifies the Host that owns the directory. */
export type HostId = Branded<'openatelier.hostId'>

/** Stable logical agent identifier within a Host. */
export type AgentId = Branded<'openatelier.agentId'>

/** Client retry key for a single create or send operation. */
export type OperationId = Branded<'openatelier.operationId'>

/** Opaque continuation position in one conversation. */
export type Cursor = Branded<'openatelier.cursor'>

/** Stable row identity across updates and retirement. */
export type ItemId = Branded<'openatelier.itemId'>

/** Identifies a message across delivery and streamed chunks. */
export type MessageId = Branded<'openatelier.messageId'>

/** Identifies one pending interaction in a Session. */
export type RequestId = Branded<'openatelier.requestId'>

/** Groups the rows produced during a turn. */
export type TurnId = Branded<'openatelier.turnId'>

/** A Session is addressed by its owning Host and its OpenAtelier identifier. */
export interface SessionRef { readonly hostId: HostId; readonly id: OaSessionId }

/** Local Host description supplied to the directory until the hosts package owns this declaration. */
export interface HostEntry {
  readonly id: HostId
  readonly name: string
  readonly isLocal: boolean
  readonly online: boolean
}

/** A selectable option whose id is independent of the displayed label. */
export interface Choice { readonly id: string; readonly label: string; readonly description: string }

/** Discovery state independent of account access. */
export type Availability = 'loading' | 'ready' | 'not-installed' | 'disabled' | 'unreachable' | 'error'

/** Account access reported for the selected working directory. */
export type Login = 'checking' | 'authenticated' | 'required' | 'unknown' | 'not-applicable'

/** Options and capabilities currently available for creation. */
export interface AgentEntry {
  readonly hostId: HostId
  readonly id: AgentId
  /** May be empty while loading. Render the localized loading state from availability. */
  readonly label: string
  readonly icon?: string
  readonly availability: Availability
  readonly version?: string
  readonly login: Login
  readonly detail?: string
  readonly models: readonly Choice[]
  readonly modes: readonly Choice[]
  readonly defaults: { readonly modelId?: string; readonly modeId?: string }
  readonly capabilities: readonly Capability[]
}

/** An absent capability must not be offered to the user. */
export type Capability = 'create' | 'send' | 'follow' | 'cancel' | 'respond'
  | 'rename' | 'archive' | 'unarchive' | 'mark-read'

/** Directory view of a Session, including the actions currently available. */
export interface SessionEntry {
  readonly ref: SessionRef
  readonly agentId: AgentId
  readonly title: string
  readonly cwd: string
  readonly updatedAt: number
  readonly archived: boolean
  readonly unread: boolean
  readonly reachable: boolean
  readonly status: 'idle' | 'running' | 'needs-input' | 'error' | 'closed'
  readonly modelId?: string
  readonly modeId?: string
  readonly recovery: 'ready' | 'requires-resume' | 'history-only' | 'unknown'
  readonly actions: readonly Capability[]
  readonly detail?: string
}

/** Replace the local view on a baseline, then apply changes by key. */
export type Change<T, K> =
  | { readonly kind: 'baseline'; readonly entries: readonly T[] }
  | { readonly kind: 'upsert'; readonly entry: T }
  | { readonly kind: 'remove'; readonly key: K }

/** Select agents for a Host and optionally a working directory. */
export interface CatalogQuery { readonly hostId: HostId; readonly cwd?: string }

/** Restrict the Session view to a Host and matching filters. */
export interface IndexQuery {
  readonly hostId: HostId
  readonly cwd?: string
  readonly agentId?: AgentId
  readonly query?: string
  readonly archived?: boolean
}

/** Agent changes keyed by logical agent id. */
export type CatalogFrame = Change<AgentEntry, AgentId>

/** Session changes keyed by the full reference. */
export type IndexFrame = Change<SessionEntry, SessionRef>

/** Discover agents and explicitly request a fresh probe. */
export interface AgentCatalog {
  list(query: CatalogQuery, signal: AbortSignal): Promise<readonly AgentEntry[]>
  follow(query: CatalogQuery, signal: AbortSignal): AsyncIterable<CatalogFrame>
  refresh(query: CatalogQuery, signal: AbortSignal): Promise<void>
}

/** Read and manage Sessions without opening a conversation. */
export interface SessionIndex {
  list(query: IndexQuery, signal: AbortSignal): Promise<readonly SessionEntry[]>
  follow(query: IndexQuery, signal: AbortSignal): AsyncIterable<IndexFrame>
  rename(ref: SessionRef, title: string, signal: AbortSignal): Promise<void>
  archive(ref: SessionRef, signal: AbortSignal): Promise<void>
  unarchive(ref: SessionRef, signal: AbortSignal): Promise<void>
  markRead(ref: SessionRef, signal: AbortSignal): Promise<void>
}

/** Reserve an empty Session with the selected creation options. */
export interface CreateInput {
  readonly operationId: OperationId
  readonly hostId: HostId
  readonly agentId: AgentId
  readonly cwd: string
  readonly modelId?: string
  readonly modeId?: string
}

/** Only plain text crosses the prompt interface. */
export type TextBlock = Pick<Extract<ACP.ContentBlock, { type: 'text' }>, 'type' | 'text'>

/** A retry uses the same operation id and prompt. */
export interface SendInput {
  readonly operationId: OperationId
  readonly prompt: readonly TextBlock[]
}

/** An unknown delivery outcome requires reconciliation before another send. */
export interface SendReceipt {
  readonly operationId: OperationId
  readonly messageId: MessageId
  readonly status: 'accepted' | 'unknown'
}

/** User-visible information for a tool decision, including missing details. */
export type Detail =
  | { kind: 'exec'; command: string; cwd: string }
  | { kind: 'write'; path: string; before: string | null; after: string }
  | { kind: 'plan'; markdown: string }
  | { kind: 'other'; description: string }
  | { kind: 'incomplete'; reason: string }

/** An approval or refusal applies only to the current request. */
export type OnceOption = Pick<ACP.PermissionOption, 'optionId' | 'name'> &
  { readonly kind: Extract<ACP.PermissionOptionKind, 'allow_once' | 'reject_once'> }

/** Answer using the original question and choice ids. */
export interface Question {
  readonly id: string
  readonly text: string
  readonly choices: readonly Choice[]
  readonly multiple: boolean
  readonly allowText: boolean
  readonly required: boolean
}

/** Requests that still require user input. */
export type Pending =
  | {
    kind: 'permission'
    requestId: RequestId
    toolCallId: string
    detail: Detail
    options: readonly OnceOption[]
  }
  | { kind: 'question'; requestId: RequestId; questions: readonly Question[] }

/** A response to one outstanding request. */
export type Answer =
  | { kind: 'permission'; optionId: string }
  | {
    kind: 'question'
    answers: readonly { questionId: string; choiceIds: readonly string[]; text?: string }[]
  }

/** Selected ACP fields with OpenAtelier message ids and tool details. */
export type PublicUpdate =
  | {
    sessionUpdate: 'user_message_chunk' | 'agent_message_chunk' | 'agent_thought_chunk'
    content: TextBlock
    messageId: MessageId
  }
  | {
    sessionUpdate: 'tool_call' | 'tool_call_update'
    toolCallId: string
    title: string
    kind: ACP.ToolKind
    status: ACP.ToolCallStatus
    detail: Detail
    outputTail?: string
    outcome?: 'denied' | 'cancelled'
  }
  | { sessionUpdate: 'plan'; entries: readonly Pick<ACP.PlanEntry, 'content' | 'priority' | 'status'>[] }

/** A visible update, interaction or terminal outcome. */
export type ConversationItem = Pending
  | { kind: 'update'; update: PublicUpdate }
  | { kind: 'turn-end'; reason: ACP.StopReason }
  | { kind: 'error'; code: FailureCode; message: string }

/** A replaceable item belonging to one turn. */
export interface Row { readonly id: ItemId; readonly turn: TurnId; readonly item: ConversationItem }

/** The current history window and all outstanding requests. */
export interface Page {
  readonly rows: readonly Row[]
  readonly pending: readonly Pending[]
  readonly hasEarlier: boolean
}

/** Each change carries the cursor for subsequent resumption. */
export type ConversationFrame = { readonly cursor: Cursor } & (
  | { kind: 'baseline'; page: Page }
  | { kind: 'upsert'; row: Row }
  | { kind: 'retire'; id: ItemId }
  | { kind: 'pending'; requests: readonly Pending[] }
)

/** Creation and messaging are separate operations with independent retry keys. */
export interface Conversation {
  create(input: CreateInput, signal: AbortSignal): Promise<SessionRef>
  follow(ref: SessionRef, from: Cursor | undefined, signal: AbortSignal): AsyncIterable<ConversationFrame>
  send(ref: SessionRef, input: SendInput, signal: AbortSignal): Promise<SendReceipt>
  respond(ref: SessionRef, requestId: RequestId, answer: Answer, signal: AbortSignal): Promise<void>
  cancel(ref: SessionRef, signal: AbortSignal): Promise<void>
}

/** Stable failure categories shared by all three services. */
export type FailureCode = 'invalid' | 'unsupported' | 'offline' | 'not-found' | 'conflict'
  | 'stale' | 'busy' | 'login-required' | 'unknown-result' | 'storage' | 'timeout' | 'cancelled' | 'turn-failed'

/** Public error details exclude the underlying provider exception. */
export interface Failure { readonly code: FailureCode; readonly message: string; readonly retryable: boolean }
