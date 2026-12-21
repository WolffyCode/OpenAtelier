/**
 * Conversations not started yet that an agent of the directory will start. The user writes in a blank DSH conversation;
 * the agent's Session is made when the first message leaves, and the tab then shows that Session.
 */
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { brandString } from '@deepseek-ai/dsh-brand'
import { errorMessage } from '@deepseek-ai/dsh-error'
import type { Context } from '@deepseek-ai/cordis'
import type { ComposerMessage, SubmitOutcome } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { RemoteError, type RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { AgentId, CommandsQuery, CreateInput, HostId, OperationId, SessionRef } from '@openatelier/agent-contracts/public'
import type { AgentChoice, ShowStarted } from '../service.ts'
import type { AgentSessions, DraftSpeaker } from '../source.ts'
import { explain, type Translate } from '../errors.ts'
import { refusalOf } from './images.ts'
import { askTrust } from './trust.ts'

declare module '@deepseek-ai/dsh-api-session-controller/client' {
  interface SessionReferenceSourceMap {
    /** A Session just made for a draft, until its first message was sent. */
    oaAgentDraft: unknown
  }
}

/** The directory's answer to starting where the user has not agreed to yet. */
const UNTRUSTED = 'oa/untrusted'

const STORAGE_KEY = 'oa.agent-choices'

type Choices = ReadonlyMap<SessionId, AgentChoice>

/** Choices outlive a reload, as the text they were made for does. */
function storedChoices(): Choices {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]')
    return new Map(Array.isArray(stored) ? stored as [SessionId, AgentChoice][] : [])
  } catch (error) {
    console.warn('[agent-sessions] stored choices could not be read', error)
    return new Map()
  }
}

/** The agent chosen per blank conversation, and starting it with the first message. */
export class AgentDrafts implements DraftSpeaker {
  readonly choices = createSnapshotStore<Choices>(storedChoices())
  /** A creation that did not come back is asked for again under its own id, so it never makes two Sessions. */
  private readonly attempts = new Map<SessionId, { readonly key: string; readonly operationId: OperationId }>()

  /** First messages whose Session is being made. */
  private readonly starting = new Map<SessionId, { readonly signal: AbortSignal; readonly outcome: Promise<SubmitOutcome> }>()

  /**
   * @param ctx - scope with the directory's Remote namespaces mounted.
   * @param hostId - Host the Sessions are made on.
   * @param sessions - receives each Session made here before the index lists it.
   * @param translate - copy of this package.
   * @param nameOf - an agent's name in the interface.
   */
  constructor(
    private readonly ctx: Context, private readonly hostId: HostId, private readonly sessions: AgentSessions,
    private readonly translate: Translate, private readonly nameOf: (agent: AgentId) => string,
  ) {
    sessions.speakForDrafts(this)
    for (const draft of this.choices.getSnapshot().keys()) this.takeMessages(draft)
  }

  private show: ShowStarted | undefined

  /** Have started drafts shown by the interface that owns their tabs. */
  showStarted(show: ShowStarted): () => void {
    this.show = show
    return () => { if (this.show === show) this.show = undefined }
  }

  /**
   * Choose the agent for a blank conversation.
   * @param draft - the conversation.
   * @param choice - the agent, or undefined to leave the conversation to DSH.
   */
  choose(draft: SessionId, choice: AgentChoice | undefined): void {
    const next = new Map(this.choices.getSnapshot())
    if (choice === undefined) {
      next.delete(draft)
      this.ctx.conversation.senders.set(draft, undefined)
    } else {
      next.set(draft, choice)
      this.takeMessages(draft)
    }
    this.choices.set(next)
    this.sessions.commands.changed(draft)
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...next]))
  }

  queryOf(draft: SessionId): CommandsQuery | undefined {
    const choice = this.choices.getSnapshot().get(draft)
    const cwd = this.ctx.sessions.list.getSnapshot().byId[draft]?.cwd
    return choice === undefined || cwd === undefined ? undefined : { hostId: this.hostId, agentId: choice.agentId, cwd }
  }

  /** A command sent before the Session is there starts it, as the first message does. */
  async say(draft: SessionId, line: string): Promise<RemoteResult<unknown>> {
    const outcome = await this.deliver(draft, { text: line, attachments: [], mode: 'queue', signal: new AbortController().signal })
    if (outcome.kind === 'success') return { ok: true, value: undefined }
    return { ok: false, error: new RemoteError('session/source-refused', outcome.text ?? '', {}) }
  }

  /** Give every draft back to DSH; the choices stay stored for the next start. */
  dispose(): void {
    for (const draft of this.choices.getSnapshot().keys()) this.ctx.conversation.senders.set(draft, undefined)
  }

  private takeMessages(draft: SessionId): void {
    this.ctx.conversation.senders.set(draft, message => this.deliver(draft, message))
  }

  private deliver(draft: SessionId, message: ComposerMessage): Promise<SubmitOutcome> {
    const running = this.starting.get(draft)
    // Pressed again before the Session is there: it is still the same first message.
    if (running?.signal.aborted === false) return running.outcome
    const outcome = this.start(draft, message).finally(() => {
      if (this.starting.get(draft)?.outcome === outcome) this.starting.delete(draft)
    })
    this.starting.set(draft, { signal: message.signal, outcome })
    return outcome
  }

  private async start(draft: SessionId, message: ComposerMessage): Promise<SubmitOutcome> {
    const choice = this.choices.getSnapshot().get(draft)
    const cwd = this.ctx.sessions.list.getSnapshot().byId[draft]?.cwd
    if (choice === undefined || cwd === undefined) return { kind: 'error', text: this.translate('start.noDirectory') }
    if (message.attachments.some(attachment => attachment.kind === 'file')) return { kind: 'error', text: this.translate('start.filesByPath') }
    const images = message.attachments.map(({ file }) => ({ mediaType: file.type, bytes: file.size }))
    const refusal = refusalOf(images, this.sessions.inputsOf(choice.agentId), this.translate)
    if (refusal !== undefined) return { kind: 'error', text: refusal }
    const created = await this.create(draft, { ...choice, hostId: this.hostId, cwd }, message.signal)
    if ('text' in created) return created
    // Taken back meanwhile; the Session waits for the message the user sends instead.
    if (message.signal.aborted) return { kind: 'error', text: this.translate('start.takenBack') }
    const session = this.sessions.adopt(created, choice, cwd)
    await this.show?.(draft, session)
    this.choose(draft, undefined)
    this.attempts.delete(draft)
    await this.send(session, message)
    return { kind: 'success' }
  }

  private async create(
    draft: SessionId, input: Omit<CreateInput, 'operationId'>, signal: AbortSignal,
  ): Promise<SessionRef | (SubmitOutcome & { readonly text: string })> {
    const key = JSON.stringify(input)
    const known = this.attempts.get(draft)
    const attempt = known?.key === key ? known : { key, operationId: brandString<OperationId>(randomUUID()) }
    this.attempts.set(draft, attempt)
    const { oaConversation } = this.ctx.remote
    const request = { ...input, operationId: attempt.operationId }
    const first = await oaConversation.create(request, signal)
    if (first.ok) return first.value
    const failure: string = first.error.code
    if (failure !== UNTRUSTED) return { kind: 'error', text: explain(first.error, this.translate) }
    const { hostId, agentId, cwd } = input
    try {
      const question = { draft, query: { hostId, agentId, cwd }, agent: this.nameOf(agentId) }
      const isTrusted = await askTrust(this.ctx, question, this.translate, signal)
      if (!isTrusted) return { kind: 'error', text: this.translate('trust.refused') }
    } catch (error) {
      return { kind: 'error', text: errorMessage(error) }
    }
    const second = await oaConversation.create(request, signal)
    return second.ok ? second.value : { kind: 'error', text: explain(second.error, this.translate) }
  }

  /** The message leaves from the Session's own composer, which keeps it as its draft should the agent refuse it. */
  private async send(session: SessionId, { text, attachments }: ComposerMessage): Promise<void> {
    await this.ctx.sessions.using(session, { source: 'oaAgentDraft', facets: { conversation: true } }, ({ binding }) => {
      const input = this.ctx.conversation.input.for(binding.ctx)
      input.setDraft(text)
      if (attachments.length > 0) this.ctx.conversation.takeAttachments(binding, attachments)
      input.submit('queue')
    })
  }
}
