import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { SubmitOutcome } from './input.ts'
import type { ComposerAttachment } from './slots.ts'
import type { InputSubmitMode } from './composer-submission.ts'

/** One plain message leaving a composer; command lines keep their own path. */
export interface ComposerMessage {
  /** Model-facing text of the draft. */
  readonly text: string
  /** What goes with it, still owned by the composer: `ctx.conversation.takeAttachments` gives it to another Session. */
  readonly attachments: readonly ComposerAttachment[]
  readonly mode: InputSubmitMode
  /** Cancelled when the user takes the message back before it was accepted. */
  readonly signal: AbortSignal
}

/**
 * Delivers one Session's messages in place of its own prompt call.
 * @param message - what the user sent.
 * @returns `success` once the message has an owner, which empties the draft; `error` keeps the draft and shows its text.
 */
export type ComposerSender = (message: ComposerMessage) => Promise<SubmitOutcome>

/** The registry face other plugins reach through `ctx.conversation.senders`. */
export interface ComposerSenders {
  /**
   * Set or clear where one Session's composer sends its messages.
   * @param sessionId - Session whose composer is affected.
   * @param sender - replacement delivery, or undefined for the Session's own prompt call.
   */
  set(sessionId: SessionId, sender: ComposerSender | undefined): void
  /**
   * Read the replacement delivery of one Session.
   * @param sessionId - Session being sent from.
   * @returns the sender, or undefined when the Session takes its own messages.
   */
  of(sessionId: SessionId): ComposerSender | undefined
}
