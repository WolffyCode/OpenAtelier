/** Messages sent from this window, from the composer's request to the message it became. */
import type { SessionRequestId } from '@deepseek-ai/dsh-api-session-controller/types'
import type { SessionSourceCalls } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { RemoteError, remoteErrorOf, type RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { NativeAttachment } from '@openatelier/agent-contracts'
import type { Destination, MessageId, SessionEntry } from '@openatelier/agent-contracts/public'
import type { AgentDeliveries, Arrived } from '../directory/deliveries.ts'
import type { AgentHistory } from '../directory/history.ts'
import { bytesOf, refusalOf } from '../directory/images.ts'
import type { PlannedMoves } from '../directory/moves.ts'
import type { SeatNames } from '../directory/names.ts'
import { BUSY } from '../directory/session-list.ts'
import type { Translate } from '../errors.ts'
import type { BusyEnter } from '../queue/busy-enter.ts'
import type { Uploads } from './uploads.ts'

/** A refusal the composer has words of its own for; one without a message is not told twice. */
const SAID_ELSEWHERE: RemoteResult<never> = { ok: false, error: new RemoteError('session/source-refused', '', {}) }

/** What sending needs. */
interface PromptParts {
  readonly translate: Translate
  readonly entryOf: (session: SessionId) => SessionEntry | undefined
  readonly names: SeatNames
  readonly uploads: Uploads
  readonly deliveries: AgentDeliveries
  readonly moves: PlannedMoves
  readonly history: AgentHistory
  /** What Enter does while a turn runs. */
  readonly busyEnter: BusyEnter
}

/** Sends messages, and knows which request each of them came from. */
export class Prompts {
  /** The files of each message sent from here. */
  readonly sentFiles = new Map<MessageId, readonly NativeAttachment[]>()
  /** The request each message was sent with. */
  readonly requests = new Map<MessageId, SessionRequestId>()
  /** Sends whose receipt has not come yet; rows wait for it, so a message never shows without its request. */
  readonly sending = new Map<SessionId, Promise<RemoteResult<Arrived>>>()

  /** @param parts - what sending needs. */
  constructor(private readonly parts: PromptParts) {}

  /** Send what the composer holds. */
  readonly prompt: SessionSourceCalls['prompt'] = async ({ sessionId, requestId, content, mode }, signal) => {
    const text = content.flatMap(part => part.type === 'text' ? [part.text] : []).join('\n')
    const inline = content.flatMap(part => part.type === 'image' ? [{ type: part.type, data: part.data, mimeType: part.mediaType }] : [])
    const entry = this.parts.entryOf(sessionId)
    const files: NativeAttachment[] = []
    for (const part of content) {
      if (part.type !== 'file') continue
      const file = this.parts.uploads.fileOf(part.receiptId)
      if (!file) return { ok: false, error: new RemoteError('session/source-refused', this.parts.translate('start.fileUnavailable'), {}) }
      files.push(file)
    }
    const attachments = [...inline, ...files]
    const to = this.parts.moves.leave(sessionId)
    const taker = to?.agentId ?? entry?.agentId
    const inputs = taker === undefined ? undefined : this.parts.names.inputsOf(taker)
    const images = inline.map(({ data, mimeType }) => ({ mediaType: mimeType, bytes: bytesOf(data) }))
    const refusal = refusalOf(images, inputs, this.parts.translate)
    if (refusal !== undefined) {
      if (to !== undefined) this.parts.moves.stay(sessionId, to)
      return { ok: false, error: new RemoteError('session/source-refused', refusal, {}) }
    }
    // Outside a running turn the composer encodes every gesture as queue. Keep the selected behavior
    // for a turn that starts before the daemon receives this prompt.
    const hasGesture = entry !== undefined && BUSY.has(entry.status)
    const asked = hasGesture ? this.parts.busyEnter.meantBy(mode, entry.status === 'needs-input') : this.parts.busyEnter.current.getSnapshot()
    const withMove = hasGesture ? 'queue' : undefined
    const whenBusy = to === undefined ? asked : withMove
    const sent = this.parts.deliveries.send(sessionId, requestId, { text, attachments, whenBusy, to }, signal).then((result) => {
      if (result.ok) {
        if (!result.value.isQueued) this.parts.history.accept(sessionId, result.value.messageId)
        this.requests.set(result.value.messageId, requestId)
        if (files.length) this.sentFiles.set(result.value.messageId, files)
      }
      return result
    })
    this.sending.set(sessionId, sent)
    try {
      const result = await sent
      if (to !== undefined && this.settleMove(sessionId, to, result)) return SAID_ELSEWHERE
      return result.ok ? { ok: true, value: { accepted: true } } : result
    } finally {
      if (this.sending.get(sessionId) === sent) this.sending.delete(sessionId)
    }
  }

  /**
   * Take in what became of a message that was to take its conversation somewhere.
   * @returns whether the composer says that it did not.
   */
  private settleMove(session: SessionId, to: Destination, result: RemoteResult<Arrived>): boolean {
    if (result.ok) {
      if (result.value.isQueued === true) this.parts.moves.waits(session)
      else this.parts.moves.arrive(session)
      return false
    }
    const code: string | undefined = remoteErrorOf(result.error.cause)?.code
    if (code === 'oa/not-switched') {
      this.parts.moves.fail(session, to, result.error.message)
      return true
    }
    // Whether it moved shows in the list. If it did not, the next try takes it there.
    this.parts.moves.stay(session, to)
    return false
  }
}
