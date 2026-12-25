/** Messages waiting for the turn to end, on the queue strip DSH shows for its own. */
import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { InboxWireState } from '@deepseek-ai/dsh-agent/types'
import type { QueueAction, SessionRequestId } from '@deepseek-ai/dsh-api-session-controller/types'
import type { MessageId as StripItemId } from '@deepseek-ai/dsh-llm/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type { MessageId, QueueChange, QueuedMessage, SessionEntry, SessionRef, SessionState, WhenBusy } from '@openatelier/agent-contracts/public'
import { explained, type Translate } from '../errors.ts'
import { jsonOf, messageContent } from '../transcript/message.ts'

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
  const handedOver: Record<string, 'sending' | 'unclear'> = {}
  // The composer shows the one that takes the conversation to somebody else, and what can be done about it.
  const shownElsewhere = queue.flatMap(({ messageId, to }) => to === undefined ? [] : [messageId])
  for (const { messageId, isSending, isUnclear } of queue) {
    if (isSending === true) handedOver[messageId] = 'sending'
    if (isUnclear === true) handedOver[messageId] = 'unclear'
  }
  return {
    'next-step': [],
    'next-turn': queue.map(({ messageId, prompt }) => {
      const rpcId = requestOf(messageId)
      return {
        id: messageId, role: 'user', content: jsonOf(messageContent(prompt)),
        source: rpcId === undefined ? { kind: 'user' } : { kind: 'user', rpcId },
      }
    }),
    ...Object.keys(handedOver).length === 0 ? {} : { handedOver },
    ...shownElsewhere.length === 0 ? {} : { shownElsewhere },
  }
}

/** Carries out what the user does with a waiting message. */
export class AgentQueue {
  /**
   * @param ctx - scope with the directory's Remote namespaces mounted.
   * @param refOf - a Session's address in the directory.
   * @param stateOf - the queue as the user sees it.
   * @param translate - copy of this package.
   */
  constructor(
    private readonly ctx: Context, private readonly refOf: (session: SessionId) => SessionRef,
    private readonly stateOf: (session: SessionId) => Pick<SessionState, 'queue' | 'queueRevision'> | undefined,
    private readonly translate: Translate,
  ) {}

  /**
   * Take a waiting message back, send it now or give it another place.
   * @param session - the Session's id in `ctx.sessions`.
   * @param itemId - the message.
   * @param action - what to do with it.
   * @returns once the directory did; rejects with `session/queue-item-not-found` when the message is being sent, was sent
   *   or the order is another one by now, and with the reason in the user's words otherwise.
   */
  async update(session: SessionId, itemId: StripItemId, action: QueueAction): Promise<void> {
    const messageId = brandString<MessageId>(itemId)
    const gone = (): RemoteError => new RemoteError('session/queue-item-not-found', 'the queue changed', { itemId })
    const { queue = [], queueRevision: revision } = this.stateOf(session) ?? {}
    let change: QueueChange = { messageId, kind: 'remove' }
    if (action.kind === 'steer') change = { messageId, kind: 'steer' }
    if (action.kind === 'move') {
      const { order, to } = action
      const shown = queue.filter(item => item.to === undefined)
      const isSameOrder = shown.length === order.length && shown.every((item, index) => item.messageId === String(order[index]))
      const next = shown[to]
      if (!isSameOrder || next === undefined || revision === undefined) throw gone()
      change = { messageId, kind: 'move', to: queue.indexOf(next), revision }
    }
    const result = await this.ctx.remote.oaConversation.changeQueue(this.refOf(session), change)
    if (result.ok) return
    const failure: string = result.error.code
    throw failure === 'oa/stale' ? gone() : explained(result.error, this.translate)
  }
}
