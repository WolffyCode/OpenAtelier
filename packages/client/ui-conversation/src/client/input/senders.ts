/** Replacement deliveries by Session: how a draft that is not this Session's to send reaches its real owner. */
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ComposerSender, ComposerSenders } from '../contract/composer-senders.ts'

/** The per-Session sender registry (one instance per plugin fiber). */
export class ComposerSenderRegistry implements ComposerSenders {
  private readonly senders = new Map<SessionId, ComposerSender>()

  /** @inheritdoc */
  set(sessionId: SessionId, sender: ComposerSender | undefined): void {
    if (sender === undefined) this.senders.delete(sessionId)
    else this.senders.set(sessionId, sender)
  }

  /** @inheritdoc */
  of(sessionId: SessionId): ComposerSender | undefined {
    return this.senders.get(sessionId)
  }
}
