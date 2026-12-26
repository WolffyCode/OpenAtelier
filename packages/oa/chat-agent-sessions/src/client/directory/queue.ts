/** Messages waiting for the turn to end. */
import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { InboxWireState } from '@deepseek-ai/dsh-agent/types'
import type { SessionRequestId } from '@deepseek-ai/dsh-api-session-controller/types'
import type { MessageId as StripItemId } from '@deepseek-ai/dsh-llm/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { RemoteError, type RemoteFailure } from '@deepseek-ai/dsh-typert-protocol'
import type { MessageId, Promotion, QueuedMessage, Seat, SessionEntry, SessionRef, WhenBusy } from '@openatelier/agent-contracts/public'
import { closedUp, explained, type Doing, type Translate } from '../errors.ts'
import { jsonOf, messageContent } from '../transcript/message.ts'

/** What an agent does instead where it does not offer what was asked. */
const NEAREST: Readonly<Record<WhenBusy, readonly WhenBusy[]>> = {
  steer: ['steer', 'queue'], interrupt: ['interrupt', 'queue'], queue: ['queue', 'steer'],
}

/**
 * Say what an agent is to do with a message while a turn runs.
 * @param entry - the Session, which says what it takes now.
 * @param mode - what the user asked for.
 * @returns the nearest thing the agent offers; undefined when it takes no message then.
 */
export function whenBusyOf(entry: SessionEntry | undefined, mode: WhenBusy): WhenBusy | undefined {
  return NEAREST[mode].find(action => entry?.actions.includes(action) === true)
}

/**
 * Say of a waiting message what its text does not.
 * @param message - the message.
 * @param nameOf - names who a conversation goes to.
 * @param translate - copy of this package.
 * @returns where it takes the conversation or who it is from; undefined for a plain one of the user.
 */
export function aboutOf({ to, from }: QueuedMessage, nameOf: (to: Seat) => string, translate: Translate): string | undefined {
  if (to !== undefined) return closedUp(translate('queue.movesTo', { name: nameOf(to) }))
  if (from?.kind === 'agent') return translate('queue.fromAgent', { title: from.title })
  return from === undefined ? undefined : translate('queue.fromChangeRequest')
}

/**
 * Read the queue as the state DSH keeps of its own.
 * @param queue - the waiting messages in their order.
 * @param requestOf - the request a message of this window was sent with, which takes the composer's own echo away.
 * @returns the state.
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
   * @param translate - copy of this package.
   */
  constructor(
    private readonly ctx: Context, private readonly refOf: (session: SessionId) => SessionRef, private readonly translate: Translate,
  ) {}

  /**
   * Take a waiting message out of the queue.
   * @param session - the Session's id in `ctx.sessions`.
   * @param itemId - the message.
   * @returns the message as it was kept; rejects with `session/queue-item-not-found` when it is being sent or was, and with
   *   the reason in the user's words otherwise.
   */
  async withdraw(session: SessionId, itemId: StripItemId): Promise<QueuedMessage> {
    const result = await this.ctx.remote.oaConversation.withdraw(this.refOf(session), brandString<MessageId>(itemId))
    if (result.ok) return result.value
    throw this.failureOf(result.error, 'withdraw', itemId)
  }

  /**
   * Send a waiting message now, and the ones ahead of it first.
   * @param session - the Session's id in `ctx.sessions`.
   * @param itemId - the message.
   * @param how - what they do to the turn that runs.
   * @returns once the agent's daemon lets them go; rejects as {@link withdraw} does.
   */
  async promote(session: SessionId, itemId: StripItemId, how: Promotion): Promise<void> {
    const result = await this.ctx.remote.oaConversation.promote(this.refOf(session), brandString<MessageId>(itemId), how)
    if (!result.ok) throw this.failureOf(result.error, 'promote', itemId)
  }

  private failureOf(error: RemoteFailure, doing: Doing, itemId: StripItemId): Error {
    const code: string = error.code
    if (code === 'oa/stale') return new RemoteError('session/queue-item-not-found', 'the queue changed', { itemId })
    return explained(error, doing, this.translate)
  }
}
