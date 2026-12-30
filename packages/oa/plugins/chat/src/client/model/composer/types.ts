import type { AgentMessageReceipt, CreationQuery, FileUploadResult, QueueSnapshot, RemoteError } from '@openatelier/contracts-backend'
import type { ChoicesState, CreateInput } from '../types.ts'

export type Opening = NonNullable<ChoicesState['opening']>

export type Upload = (file: File, signal?: AbortSignal) => Promise<FileUploadResult | { failure: RemoteError }>
export type UploadedAttachment = Extract<NonNullable<CreateInput['attachments']>[number], { type: 'uploaded_file' }>

export interface MessageContent {
  text: string
  attachments: UploadedAttachment[]
}
/**
 * A message that is not settled. Each has its own field in the tab, so a reply only settles the one it belongs to.
 * - `sent`: no reply is known. Never sent again on its own.
 * - `withdrawing`: about to be taken out of the queue for editing, where it is `queuedId`.
 * - `failed`: a first message that opened no conversation; it stays where it was sent until the user decides.
 * - `unsent`: refused, taken out of the queue, or moved aside for another draft.
 */
export type KeptMessage = MessageContent & {
  id: string
  step: 'sent' | 'withdrawing' | 'failed' | 'unsent'
  /** Why there is no conversation yet. The words of a provider can hold paths, so they stay in this window. */
  failure?: Pick<RemoteError, 'name' | 'code'>
  queuedId?: string
  creation?: CreationQuery
}
/** `active`: this window waits for the reply. `reason`: what a provider said, for this window alone. */
export type HeldMessage = KeptMessage & { active?: true; reason?: string }
/** What a first message was sent with. The same draft has to repeat this request, or a second conversation opens. */
export type FirstSubmission = MessageContent & { opening: Opening; retryOf?: string }
export type ComposerDraft = {
  inputId?: string | undefined
  draftId?: string
  text?: string
  attachments?: (UploadedAttachment & { position?: number })[]
  /** Oldest first. */
  kept?: KeptMessage[]
  first?: FirstSubmission[]
  failure?: Pick<RemoteError, 'name' | 'code'>
}

/** Local progress and errors are never part of a saved draft. File bytes stay with the uploader. */
/** `position` is given once, when the file is chosen. Uploads finish in any order. */
export type ComposerAttachment = { localId: string; position: number; selectedHere?: true } & (
  | { attachment: UploadedAttachment; upload: 'ready' }
  | { attachment: null; fileName: string; upload: 'uploading'; progress: number }
  | { attachment: null; fileName: string; upload: 'failed'; error: RemoteError }
)

export interface OutgoingMessage {
  /** The user explicitly requested queueing. Delivery still follows the native receipt. */
  queued?: boolean
  messageId: string
  text: string
  attachments: readonly UploadedAttachment[]
}

export interface ComposerState {
  /** The tab's draftId stays fixed for first-message retries. The input ID changes with each new draft. */
  inputId?: string | undefined
  /** Files selected here whose draft was replaced elsewhere. They are local and cannot be submitted. */
  detached?: readonly ComposerAttachment[]
  outgoing: readonly OutgoingMessage[]
  /** Native history omits ordinary files. These names live with this window's model, outside the saved draft. */
  sentFiles?: ReadonlyMap<string, readonly string[]>
  draftId: string
  text: string
  attachments: readonly ComposerAttachment[]
  /** Oldest first. This window still waits for the reply about an active one. */
  kept: readonly HeldMessage[]
  first: readonly FirstSubmission[]
  /** The first message with an unknown outcome. The user may restore or discard it, but it must not be retried automatically. */
  unchecked?: string | undefined
  sending: boolean
  stopping: boolean
  stopError: RemoteError | null
  receipt: AgentMessageReceipt | null
  queue?: QueueSnapshot | null
  queueError?: RemoteError | null
  error: RemoteError | null
}

export interface ComposerCommands {
  setText(text: string): void
  send(behavior?: 'steer' | 'interrupt' | 'queue'): Promise<void>
  stop(): Promise<void>
  /** The newest one, unless told which. */
  restoreUnsent(id?: string): void
  discardUnsent(id?: string): void
  retryInitial(): Promise<void>
  dismissNotice(): void
  addFiles?(files: readonly File[], upload: Upload, role?: 'image' | 'file'): Promise<void>
  removeAttachment?(localId: string): void
  adoptAttachment?(localId: string): void
  retryAttachment?(localId: string, upload: Upload): Promise<void>
  editQueued?(messageId: string): Promise<void>
  removeQueued?(messageId: string): Promise<void>
  sendQueuedNow?(messageId: string): Promise<boolean>
  retryQueue?(): void
}
