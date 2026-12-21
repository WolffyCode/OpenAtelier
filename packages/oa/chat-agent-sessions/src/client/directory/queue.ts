/** Messages waiting for the turn to end, on the queue strip DSH shows for its own. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { Context } from '@deepseek-ai/cordis'
import type { InboxWireState } from '@deepseek-ai/dsh-agent/types'
import type { QueueAction, SessionRequestId } from '@deepseek-ai/dsh-api-session-controller/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import type { MessageId, QueuedMessage, SessionEntry, SessionRef, WhenBusy } from '@openatelier/agent-contracts/public'
import { explained, type Translate } from '../errors.ts'
import { jsonOf, messageContent } from '../transcript/message.ts'
import type { AgentDeliveries } from './deliveries.ts'
import type { SessionTrust } from './trust.ts'

/**
 * Say what an agent is to do with a message while a turn runs.
 * @param entry - the Session, which says what it takes now.
 * @param mode - what the user asked for.
 * @returns the nearest thing the agent offers; undefined when it takes no message then.
 */
export function whenBusyOf(entry: SessionEntry | undefined, mode: 'queue' | 'steer'): WhenBusy | undefined {
  const canDo = (action: 'queue' | 'steer'): boolean => entry?.actions.includes(action) === true
  if (mode === 'steer' && canDo('steer')) return 'steer'
  return canDo('queue') ? 'queue' : undefined
}

/**
 * Read the queue as the state DSH's strip shows.
 * @param queue - the waiting messages in their order.
 * @param requestOf - the request a message of this window was sent with, which takes the composer's own echo away.
 * @returns the strip's rows.
 */
export function inboxOf(queue: readonly QueuedMessage[], requestOf: (message: MessageId) => SessionRequestId | undefined): InboxWireState {
  return {
    'next-step': [],
    'next-turn': queue.map(({ messageId, prompt }) => {
      const rpcId = requestOf(messageId)
      return {
        id: messageId, role: 'user', content: jsonOf(messageContent(prompt)),
        source: rpcId === undefined ? { kind: 'user' } : { kind: 'user', rpcId },
      }
    }),
  }
}

/** Carries out what the user does with a waiting message. */
export class AgentQueue {
  /**
   * @param ctx - scope with the directory's Remote namespaces mounted.
   * @param refOf - a Session's address in the directory.
   * @param deliveries - sends a changed message.
   * @param translate - copy of this package.
   * @param trust - asks about a directory that brings more than the user agreed to.
   */
  constructor(
    private readonly ctx: Context, private readonly refOf: (session: SessionId) => SessionRef,
    private readonly deliveries: AgentDeliveries, private readonly translate: Translate,
    private readonly trust: Pick<SessionTrust, 'retry'>,
  ) {}

  /**
   * Take a waiting message back, send it now or change its text. An agent cannot change one that waits, so the changed
   * one waits behind the others. The strip offers no change of a message with images.
   * @param entry - its Session.
   * @param session - the Session's id in `ctx.sessions`.
   * @param message - the message.
   * @param action - what to do with it.
   * @returns once the agent did; rejects with the reason in the user's words.
   */
  async update(entry: SessionEntry, session: SessionId, message: MessageId, action: QueueAction): Promise<void> {
    const { oaConversation } = this.ctx.remote
    const ref = this.refOf(session)
    if (action.kind === 'steer') {
      const how = entry.actions.includes('steer') ? 'steer' : 'interrupt'
      const promoted = await this.trust.retry(session, () => oaConversation.promote(ref, message, how))
      if (!promoted.ok) throw explained(promoted.error, this.translate)
      return
    }
    const withdrawn = await oaConversation.withdraw(ref, message)
    if (!withdrawn.ok) throw explained(withdrawn.error, this.translate)
    if (action.kind === 'remove') return
    const text = action.content.map(block => block.text).join('\n')
    const requestId = brandString<SessionRequestId>(randomUUID())
    const sent = await this.deliveries.send(session, requestId, { text, whenBusy: 'queue', isFromQueue: true }, undefined)
    // The message was taken back already, so its new text goes to the composer.
    if (!sent.ok) this.deliveries.giveBack(session, text)
  }
}
