/** Messages that wait for a turn to end: taking one back, sending one on. */
import type { Context } from '@deepseek-ai/cordis'
import type { SessionSourceCalls } from '@deepseek-ai/dsh-api-session-controller/client'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { MessageId as StripItemId } from '@deepseek-ai/dsh-llm/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol'
import type { QueuedMessage, SessionEntry } from '@openatelier/agent-contracts/public'
import type { PlannedMoves } from '../directory/moves.ts'
import type { SeatNames } from '../directory/names.ts'
import { aboutOf, type AgentQueue } from '../directory/queue.ts'
import type { AgentStates } from '../directory/states.ts'
import { unsupported, type Translate } from '../errors.ts'
import type { Uploads } from '../send/uploads.ts'
import { draftOf } from '../transcript/message.ts'
import type { BusyEnter } from './busy-enter.ts'
import type { TakenBack } from './QueueStrip.tsx'
import { putInComposer } from './taken-back.ts'

/** The queue and the composer. */
interface WaitingParts {
  /** Scope with DSH's conversation services. */
  readonly ctx: Context
  readonly translate: Translate
  readonly entryOf: (session: SessionId) => SessionEntry | undefined
  readonly names: SeatNames
  readonly uploads: Uploads
  readonly queue: AgentQueue
  readonly states: AgentStates
  readonly moves: PlannedMoves
  readonly busyEnter: BusyEnter
}

/** What the user does with the messages that wait. */
export class WaitingMessages {
  /** @param parts - the queue and the composer. */
  constructor(private readonly parts: WaitingParts) {}

  /** What the queue strip says of a waiting message beside its text. */
  aboutOf(session: SessionId, message: QueuedMessage): string | undefined {
    const from = this.parts.entryOf(session)?.agentId
    return aboutOf(message, to => this.parts.names.nameOf(from, to), this.parts.translate)
  }

  /** Take a message out of the queue or send it on. */
  readonly update: SessionSourceCalls['updateQueue'] = async ({ sessionId, itemId, action }) => {
    if (this.parts.entryOf(sessionId) === undefined) return unsupported()
    // DSH changes the text of a message where it waits. Here it is taken back into the composer, by `takeBack`.
    if (action.kind === 'edit') return unsupported()
    try {
      if (action.kind === 'remove') await this.parts.queue.withdraw(sessionId, itemId)
      else await this.parts.queue.promote(sessionId, itemId, 'steer')
    } catch (error) {
      const failure = remoteErrorOf(error)
      if (failure === undefined) throw error
      return { ok: false, error: failure }
    }
    return { ok: true, value: { accepted: true } }
  }

  /**
   * Put a waiting message into the composer to change it there, in place of what is in it.
   * @param session - its conversation, open in this window.
   * @param itemId - the message.
   * @returns what became of it; rejects with the queue and the composer as they were.
   */
  async takeBack(session: SessionId, itemId: StripItemId): Promise<TakenBack> {
    const binding = this.parts.ctx.sessions.binding(session)
    if (binding === undefined) throw /* plain-error: Only a strip on screen asks. */ new Error(`Session ${session} is not open`)
    let message: QueuedMessage
    try {
      message = await this.parts.queue.withdraw(session, itemId)
    } catch (error) {
      if (remoteErrorOf(error)?.code === 'session/queue-item-not-found') return 'sent'
      throw error
    }
    this.planAgain(session, message.to)
    const draft = draftOf(message.prompt)
    await putInComposer(this.parts.ctx, binding, draft, draft.files?.map(file => this.parts.uploads.keepFile(file)))
    return 'taken'
  }

  /** Send a waiting message now, and the ones ahead of it first. */
  sendNow(session: SessionId, itemId: StripItemId): Promise<void> {
    return this.parts.queue.promote(session, itemId, this.parts.busyEnter.promotion())
  }

  /** A message taken back to be changed goes where it was to go, once it is sent again. */
  private planAgain(session: SessionId, to: QueuedMessage['to']): void {
    if (to?.supplierId === undefined || to.modelId === undefined) return
    const { agentId, supplierId, modelId, strengthId, modeId } = to
    this.parts.moves.plan(session, {
      agentId, supplierId, modelId, ...strengthId === undefined ? {} : { strengthId }, ...modeId === undefined ? {} : { modeId },
    })
  }

  /** Have the waiting messages go out now, in their order, after a stop held them back. */
  async sendWaiting(sessionId: SessionId): Promise<void> {
    const last = this.parts.states.current.getSnapshot().get(sessionId)?.queue?.at(-1)
    if (last === undefined) return
    await this.sendNow(sessionId, brandString<StripItemId>(last.messageId))
  }
}
