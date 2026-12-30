import type {
  AgentSnapshotPayload, Args, Backend, CallMethod, FetchAgentTimelinePayload, methods, RemoteError, Result, TimelineItem,
} from '@openatelier/contracts-backend'
import type { chatApis } from '@openatelier/contracts-plugin'
import type { Business, ProviderUpdate } from '@openatelier/frontend-plugin-kernel'
import type { ChoiceDraft, ChoicesCommands, ChoicesState } from './choices/types.ts'
import type { ComposerDraft, ComposerCommands, ComposerState } from './composer/types.ts'
import type { RequestsCommands, RequestsState } from './requests/types.ts'
import type { ChatTarget, SessionCommands, SessionState } from './session/types.ts'
import type { TimelineCommands, TimelineState } from './timeline/types.ts'

export type * from './choices/types.ts'
export type * from './composer/types.ts'
export type * from './requests/types.ts'
export type * from './session/types.ts'
export type * from './timeline/types.ts'

export type CreateInput = Args<typeof methods.create>[0]
export type ChatApi = Pick<Business, 'invoke' | 'subscribe'>
type ChatMethod = (typeof methods)[keyof typeof chatApis]
type ChatCall = Extract<ChatMethod, CallMethod>
type ChatStream = Exclude<ChatMethod, CallMethod>

/** The public API uses positional tuples for direct calls and an empty object for bootstrap. */
export interface ChatCalls {
  invoke<M extends ChatCall>(id: M, input: M extends typeof methods.bootstrap ? Record<string, never> : Args<M>): Promise<Result<M>>
  subscribe<M extends ChatStream>(id: M, input: Args<M>): ReturnType<Backend[M]>
}

/** Each top-level key is synchronized independently. Only Sessions publishes tab changes. */
export type Draft = ComposerDraft & ChoiceDraft

export interface ChatState {
  readonly session: SessionState
  readonly timeline: TimelineState
  readonly requests: RequestsState
  readonly composer: ComposerState
  readonly choices: ChoicesState
}

export interface ChatCommands {
  readonly session: SessionCommands
  readonly timeline: TimelineCommands
  readonly requests: RequestsCommands
  readonly composer: ComposerCommands
  readonly choices: ChoicesCommands
}

export interface Part<State, Commands> {
  readonly initial: State
  start(host: PartHost<State>): PartHandle<Commands>
}
export interface PartHost<State> {
  read(): ChatState
  write(change: Partial<State>): void
  api(): ChatCalls | undefined
}

/** Session dispatches a snapshot and its native events in order, before notifying any view. */
export interface PartEvents {
  receive?(item: TimelineItem): void
  providers?(update: ProviderUpdate): void
  page?(page: FetchAgentTimelinePayload): void
  snapshot?(agent: AgentSnapshotPayload): void
  sent?(): void
  /** The text or attachments were changed in this window, never by a restored draft. */
  edited?(): void
  connected?(): void | Promise<void>
  /** The active snapshot may have arrived before the unarchive reply. */
  restoreSettled?(): void
  restore?(draft: Draft): void
  refreshing?(): void
  disconnected?(error: RemoteError): void
  dispose?(): void
}
export interface PartHandle<Commands> extends PartEvents {
  readonly commands: Commands
}
export type ChatPart<K extends keyof ChatState> = Part<ChatState[K], ChatCommands[K]>

/** Both official and replacement views receive exactly this surface. */
export interface ChatViewModel {
  readonly commands: ChatCommands
  getSnapshot(): ChatState
  subscribe(listener: () => void): () => void
}

export interface ChatModel extends ChatViewModel {
  reconcile(draft: Draft, target?: ChatTarget): void
  receiveProviders(update: ProviderUpdate): void
  receiveAgent(agent: AgentSnapshotPayload): void
  recheckAgent(): Promise<void>
  reportConnectionFailure(error: RemoteError): void
  connect(api: ChatApi, ended?: AbortSignal): Promise<void>
  dispose(): Promise<void>
}
