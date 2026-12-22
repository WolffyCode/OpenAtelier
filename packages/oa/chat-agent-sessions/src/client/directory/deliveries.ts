/**
 * Messages on their way to an agent. One whose delivery stays unclear holds up every later message of its Session, so
 * it is looked up, handed back to the composer or sent again under its own id, which never delivers it twice.
 */
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { brandString } from '@deepseek-ai/dsh-brand'
import { errorMessage } from '@deepseek-ai/dsh-error'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionBinding } from '@deepseek-ai/dsh-api-session-controller/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { DraftInitializationOptions, SessionInput } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { RemoteError, type RemoteFailure, type RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { MessageId, OperationId, PromptBlock, Reconciled, SessionRef, WhenBusy } from '@openatelier/agent-contracts/public'
import { explained, type Translate } from '../errors.ts'
import { type SessionTrust, UNTRUSTED } from './trust.ts'

/** What goes with a message beside its text. */
export type MessageAttachment = Exclude<PromptBlock, { type: 'text' }>

/** A message as it leaves. */
export interface Outgoing {
  readonly text: string
  readonly attachments?: readonly MessageAttachment[] | undefined
  /** Part of what the directory knows the message by, so another try repeats it. */
  readonly whenBusy?: WhenBusy | undefined
  /** Changed on the queue strip, so the composer never held it and the same words written there are another message. */
  readonly isFromQueue?: true | undefined
}

/** A message that left and whose arrival is not certain. */
interface Unsettled extends Partial<Omit<Outgoing, 'attachments'>> {
  readonly operationId: OperationId
  /** Unknown for a message sent from another window. */
  readonly text?: string
  /** Set for a message with attachments, which are too large to outlive the page. */
  readonly hasAttachments?: true | undefined
  /** The agent could not tell whether it arrived. */
  readonly isUnclear: boolean
}

/** What the composer has to know of the messages before the one being written. */
export interface Delivery {
  readonly unsettled?: Unsettled
  /** Text that did not arrive and goes back to the composer. */
  readonly lost?: string
  /** Text that did arrive, though the composer still holds it, and with it the attachments. */
  readonly arrived?: string
  /** The first message went without the conversation it was to go on from; until the user saw it or sent another. */
  readonly isWithoutOrigin?: true
}

type Deliveries = ReadonlyMap<SessionId, Delivery>

const STORAGE_PREFIX = 'oa.agent-delivery.'

/** The failure may have come after the message arrived. */
const UNCERTAIN: ReadonlySet<string> = new Set(['oa/unknown-result', 'oa/offline', 'oa/timeout', 'oa/cancelled'])

function isRefusal({ code }: RemoteFailure): boolean {
  return code.startsWith('oa/') && !UNCERTAIN.has(code)
}

/** One entry per Session, so windows that share the storage do not overwrite each other's. */
function storedDeliveries(): Deliveries {
  const keys = Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index) ?? '')
  const stored = new Map<SessionId, Delivery>()
  for (const key of keys) {
    if (!key.startsWith(STORAGE_PREFIX)) continue
    try {
      stored.set(brandString<SessionId>(key.slice(STORAGE_PREFIX.length)), JSON.parse(localStorage.getItem(key) ?? '{}') as Delivery)
    } catch (error) {
      console.warn('[agent-sessions] a stored message could not be read', error)
    }
  }
  return stored
}

/** Keeps each message until it is certain what became of it, across a reload too. */
export class AgentDeliveries {
  readonly current = createSnapshotStore<Deliveries>(storedDeliveries())
  private readonly leaving = new Set<SessionId>()
  /** What went with a message not settled yet, to send it again. */
  private readonly attached = new Map<OperationId, readonly MessageAttachment[]>()
  /** The last message of each Session on its way; the next one waits, as it may read the same. */
  private readonly last = new Map<SessionId, Promise<unknown>>()
  private readonly checking = new Map<SessionId, Promise<Reconciled>>()
  /** Unclear messages the list already had looked up; opening the conversation asks again. */
  private readonly listed = new Set<OperationId>()

  /**
   * @param ctx - scope with the directory's Remote namespaces mounted.
   * @param refOf - a Session's address in the directory.
   * @param translate - copy of this package.
   * @param trust - asks about a directory that brings more than the user agreed to.
   */
  constructor(
    private readonly ctx: Context, private readonly refOf: (session: SessionId) => SessionRef, private readonly translate: Translate,
    private readonly trust: Pick<SessionTrust, 'ask'>,
  ) {}

  /**
   * Send a message. One the composer still holds goes out under the id of its first try while that one is not settled.
   * @param session - receives it.
   * @param requestId - id of this try.
   * @param message - the message; another try goes out as the first one did.
   * @param signal - gives up waiting.
   * @returns the message's id once it arrived; any failure leaves the text to the caller.
   */
  async send(session: SessionId, requestId: string, message: Outgoing, signal: AbortSignal | undefined): Promise<RemoteResult<MessageId>> {
    const before = this.last.get(session)
    const sent = Promise.resolve(before).catch(() => undefined).then(() => this.sendNext(session, requestId, message, signal))
    this.last.set(session, sent)
    try {
      return await sent
    } finally {
      if (this.last.get(session) === sent) this.last.delete(session)
    }
  }

  private async sendNext(
    session: SessionId, requestId: string, message: Outgoing, signal: AbortSignal | undefined,
  ): Promise<RemoteResult<MessageId>> {
    const before = this.of(session).unsettled
    const isAnotherTry = before?.operationId === requestId || before !== undefined && this.isSame(before, message)
    if (before !== undefined && !isAnotherTry && await this.check(session) === 'unknown') return this.failed('delivery.first')
    const { unsettled } = this.of(session)
    const operationId = unsettled?.operationId ?? brandString<OperationId>(requestId)
    const { whenBusy, isFromQueue } = unsettled ?? message
    const { text, attachments = [] } = message
    this.leaving.add(session)
    try {
      return await this.deliver(session, { operationId, text, attachments, whenBusy, isFromQueue, isUnclear: false }, signal)
    } finally {
      this.leaving.delete(session)
    }
  }

  /** Whether the composer sends an unsettled message again. */
  private isSame(before: Unsettled, { text, attachments = [] }: Outgoing): boolean {
    const known = this.attached.get(before.operationId) ?? []
    return before.text === text && before.isFromQueue !== true && JSON.stringify(known) === JSON.stringify(attachments)
  }

  /** Send the unclear message once more; the composer still holding it is cleared when it arrives. */
  async resend(session: SessionId): Promise<void> {
    const { unsettled } = this.of(session)
    const text = unsettled?.text
    const attachments = unsettled === undefined ? undefined : this.attached.get(unsettled.operationId)
    // Without what went with it the message would be another one under the same id.
    if (unsettled === undefined || text === undefined || unsettled.hasAttachments === true && attachments === undefined) {
      await this.check(session)
      return
    }
    const result = await this.send(session, unsettled.operationId, { text, attachments }, undefined)
    if (result.ok) this.change(session, { arrived: text })
  }

  /**
   * Take in what the directory lists as unclear.
   * @param session - the Session.
   * @param undelivered - the message it waits for, if any.
   */
  listedAs(session: SessionId, undelivered: OperationId | undefined): void {
    if (this.leaving.has(session)) return
    const { unsettled } = this.of(session)
    if (undelivered === undefined) {
      // The directory learned meanwhile what became of it.
      if (unsettled?.isUnclear === true) this.look(session)
      return
    }
    if (this.listed.has(undelivered)) return
    this.listed.add(undelivered)
    if (unsettled?.operationId !== undelivered) this.change(session, { unsettled: { operationId: undelivered, isUnclear: false } })
    this.look(session)
  }

  /** The conversation is on screen: a message not certain yet is looked up again. */
  opened(session: SessionId): void {
    if (this.of(session).unsettled !== undefined && !this.leaving.has(session)) this.look(session)
  }

  /**
   * Bring the composer up to date: text that arrived leaves it, and text that did not returns to an empty one.
   * @param session - an open Session.
   */
  refreshComposer(session: SessionId): void {
    const { lost, arrived } = this.of(session)
    const { draft } = this.composerOf(session).state.getSnapshot()
    if (arrived !== undefined) {
      if (draft.trim() === arrived.trim()) this.initialize(session, { whenDraftExists: 'replace', releaseAttachments: true })
      this.change(session, { arrived: undefined })
    }
    if (lost === undefined) return
    const isStillThere = draft.trim() === lost.trim()
    if (!isStillThere && !this.initialize(session, { prompt: lost, whenDraftExists: 'keep' })) return
    this.change(session, { lost: undefined })
    this.composerOf(session).notify('info', this.translate('delivery.returned'))
  }

  /** The user knows that the earlier conversation was not taken along. */
  seeOrigin(session: SessionId): void {
    this.change(session, { isWithoutOrigin: undefined })
  }

  /** Add the text that did not arrive to what the user is writing. */
  putBack(session: SessionId): void {
    const { lost } = this.of(session)
    if (lost !== undefined && this.initialize(session, { prompt: lost, whenDraftExists: 'append' })) this.change(session, { lost: undefined })
  }

  private initialize(session: SessionId, options: DraftInitializationOptions): boolean {
    return this.ctx.conversation.input.requestDraftInitialization(this.bindingOf(session), options) === 'applied'
  }

  private composerOf(session: SessionId): SessionInput {
    return this.ctx.conversation.input.for(this.bindingOf(session).ctx)
  }

  private bindingOf(session: SessionId): SessionBinding {
    const binding = this.ctx.sessions.binding(session)
    if (binding === undefined) throw /* plain-error: Only the composer on screen asks. */ new Error(`Session ${session} is not open`)
    return binding
  }

  private async deliver(
    session: SessionId, { attachments = [], ...message }: Unsettled & Outgoing, signal: AbortSignal | undefined, wasAsked = false,
  ): Promise<RemoteResult<MessageId>> {
    const { operationId, text, whenBusy } = message
    const input = { operationId, prompt: [...text === '' ? [] : [{ type: 'text' as const, text }], ...attachments], ...whenBusy === undefined ? {} : { whenBusy } }
    const isRetry = this.of(session).unsettled !== undefined
    const unsettled: Unsettled = { ...message, ...attachments.length === 0 ? {} : { hasAttachments: true } }
    if (attachments.length > 0) this.attached.set(operationId, attachments)
    this.change(session, { unsettled })
    const send = () => this.ctx.remote.oaConversation.send(this.refOf(session), input, signal)
    const first = await send()
    // A refusal of another try says nothing about the first one.
    const isRefused = !first.ok && isRefusal(first.error)
    if (isRefused && !isRetry) this.change(session, { unsettled: undefined })
    const failure: string | undefined = first.ok ? undefined : first.error.code
    if (failure === UNTRUSTED && !wasAsked) {
      const problem = await this.untrusted(session, signal, isRetry)
      if (problem !== undefined) {
        // It may have arrived on an earlier try: that is still not known, and the strip above the composer goes on saying so.
        if (isRetry) this.change(session, { unsettled: { ...unsettled, isUnclear: true } })
        return { ok: false, error: new RemoteError('session/source-refused', problem, {}) }
      }
      // The Host keeps a refused id as refused, and nothing left under it. One that may have arrived keeps its id.
      const next = isRetry ? operationId : brandString<OperationId>(randomUUID())
      return this.deliver(session, { ...message, operationId: next, attachments }, signal, true)
    }
    if (isRefused && !isRetry) {
      return { ok: false, error: explained(first.error, this.translate) }
    }
    const outcome = first.ok && first.value.status === 'accepted' ? 'accepted' : await this.outcomeOf(session, operationId) ?? 'unknown'
    switch (outcome) {
      case 'accepted': {
        this.change(session, { unsettled: undefined, ...signal?.aborted === true ? { arrived: text } : {} })
        // A message that arrived is not sent again; the directory answers with the receipt it kept.
        const receipt = first.ok ? first : await send()
        // It asks for something in the next message, so that one ends it.
        if (receipt.ok) this.change(session, { isWithoutOrigin: receipt.value.withoutOrigin === true ? true : undefined })
        return receipt.ok ? { ok: true, value: receipt.value.messageId } : { ok: false, error: explained(receipt.error, this.translate) }
      }
      case 'not-delivered':
        this.change(session, { unsettled: undefined })
        return this.failed('delivery.notSent')
      case 'unknown':
        this.change(session, { unsettled: { ...unsettled, isUnclear: true } })
        // The strip above the composer says so, with what can be done.
        return { ok: false, error: isRefused ? explained(first.error, this.translate) : new RemoteError('session/source-refused', '', {}) }
    }
  }

  /**
   * @param isRetry - the message went out before, and may have arrived then.
   * @returns why a message cannot leave although the user was asked about the directory, undefined when it can now.
   */
  private async untrusted(session: SessionId, signal: AbortSignal | undefined, isRetry: boolean): Promise<string | undefined> {
    try {
      const isTrusted = await this.trust.ask(session)
      if (isTrusted && signal?.aborted !== true) return undefined
      return this.translate(isRetry ? 'trust.notConfirmed' : 'trust.notSent')
    } catch (error) {
      return errorMessage(error)
    }
  }

  /** @returns what became of the message, or undefined when nobody could be asked. */
  private async outcomeOf(session: SessionId, operationId: OperationId): Promise<Reconciled | undefined> {
    const result = await this.ctx.remote.oaConversation.reconcile(this.refOf(session), operationId)
    if (result.ok) return result.value
    const failure: string = result.error.code
    // The directory keeps no record of a message that never reached it.
    return failure === 'oa/not-found' ? 'not-delivered' : undefined
  }

  private check(session: SessionId): Promise<Reconciled> {
    const running = this.checking.get(session)
    if (running !== undefined) return running
    const check = this.settle(session).finally(() => { this.checking.delete(session) })
    this.checking.set(session, check)
    return check
  }

  private async settle(session: SessionId): Promise<Reconciled> {
    const { unsettled } = this.of(session)
    if (unsettled === undefined) return 'accepted'
    const told = await this.outcomeOf(session, unsettled.operationId)
    // The agent was not reachable; the list tells when it is, and then it is asked again.
    if (told === undefined) this.listed.delete(unsettled.operationId)
    const outcome = told ?? 'unknown'
    const { unsettled: current } = this.of(session)
    // Sent again while this was asked: that try settles it.
    if (this.leaving.has(session) || current?.operationId !== unsettled.operationId) return outcome
    const { text } = unsettled
    switch (outcome) {
      case 'accepted':
        this.change(session, { unsettled: undefined, arrived: text })
        break
      case 'not-delivered':
        this.change(session, { unsettled: undefined })
        if (text !== undefined && text !== '') this.giveBack(session, text)
        break
      case 'unknown':
        this.change(session, { unsettled: { ...unsettled, isUnclear: true } })
        break
    }
    return outcome
  }

  /** Have text that did not arrive return to the composer, or wait above it while the user writes something else. */
  giveBack(session: SessionId, text: string): void {
    const { lost } = this.of(session)
    this.change(session, { lost: lost === undefined ? text : `${lost}\n${text}` })
  }

  private look(session: SessionId): void {
    this.check(session).catch((error: unknown) => { console.warn('[agent-sessions] a message could not be looked up', error) })
  }

  private of(session: SessionId): Delivery {
    return this.current.getSnapshot().get(session) ?? {}
  }

  private change(session: SessionId, changes: { readonly [Key in keyof Delivery]?: Delivery[Key] | undefined }): void {
    const left = Object.entries({ ...this.of(session), ...changes }).filter(([, value]) => value !== undefined)
    const next = new Map(this.current.getSnapshot())
    const settling = this.of(session).unsettled?.operationId
    if (settling !== undefined && 'unsettled' in changes && changes.unsettled?.operationId !== settling) this.attached.delete(settling)
    if (left.length === 0) {
      next.delete(session)
      localStorage.removeItem(STORAGE_PREFIX + session)
    } else {
      const delivery: Delivery = Object.fromEntries(left)
      next.set(session, delivery)
      localStorage.setItem(STORAGE_PREFIX + session, JSON.stringify(delivery))
    }
    this.current.set(next)
  }

  private failed(key: 'delivery.first' | 'delivery.notSent'): RemoteResult<never> {
    return { ok: false, error: new RemoteError('session/source-refused', this.translate(key), {}) }
  }
}
