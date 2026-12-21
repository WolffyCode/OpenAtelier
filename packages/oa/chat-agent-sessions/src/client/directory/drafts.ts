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
import type { AgentEntry, AgentId, CommandsQuery, CreateInput, HostId, OperationId, Origin, SessionRef } from '@openatelier/agent-contracts/public'
import type { AgentChoice, ShowStarted } from '../service.ts'
import type { AgentSessions, DraftSpeaker } from '../source.ts'
import { explain, type Translate } from '../errors.ts'
import { storedMap, storeMap } from '../stored.ts'
import { refusalOf } from './images.ts'
import { canGoOnFrom, OriginStore, sessionOf } from './origins.ts'
import { askTrust, inConversation } from './trust.ts'

declare module '@deepseek-ai/dsh-api-session-controller/client' {
  interface SessionReferenceSourceMap {
    /** A Session just made for a draft, until its first message was sent. */
    oaAgentDraft: unknown
  }
}

/** The directory's answer to starting where the user has not agreed to yet. */
const UNTRUSTED = 'oa/untrusted'

/** Answers that settle that no Session was made; after any other one there may be one. */
const NEVER_MADE: ReadonlySet<string> = new Set([
  'oa/invalid', 'oa/unsupported', 'oa/not-found', 'oa/login-required', 'oa/busy',
])

/** A creation whose answer has not come: what was asked for, and the id that keeps it one Session. */
interface Attempt { readonly key: string; readonly operationId: OperationId }

const CHOICES_KEY = 'oa.agent-choices'
const ATTEMPTS_KEY = 'oa.agent-attempts'

type Choices = ReadonlyMap<SessionId, AgentChoice>

/** The agent chosen per blank conversation, and starting it with the first message. */
export class AgentDrafts implements DraftSpeaker {
  /** Outlives a reload, as the text it was made for does. */
  readonly choices = createSnapshotStore<Choices>(storedMap(CHOICES_KEY))
  /** The earlier conversations blank ones go on from. */
  readonly origins = new OriginStore()
  /**
   * A creation that did not come back is asked for again under its own id, so it never makes two
   * Sessions, not even when the page was reloaded meanwhile.
   */
  private readonly attempts = storedMap<SessionId, Attempt>(ATTEMPTS_KEY)

  /** First messages whose Session is being made. */
  private readonly starting = new Map<SessionId, { readonly signal: AbortSignal; readonly outcome: Promise<SubmitOutcome> }>()

  /**
   * @param ctx - scope with the directory's Remote namespaces mounted.
   * @param hostId - Host the Sessions are made on.
   * @param sessions - receives each Session made here before the index lists it.
   * @param translate - copy of this package.
   * @param agentOf - an agent of the catalog.
   */
  constructor(
    private readonly ctx: Context, private readonly hostId: HostId, private readonly sessions: AgentSessions,
    private readonly translate: Translate, private readonly agentOf: (agent: AgentId) => AgentEntry | undefined,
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
    storeMap(CHOICES_KEY, next)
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
    const origin = this.originOf(draft, choice.agentId)
    const made = { ...choice, ...origin === undefined ? {} : { origin } }
    const created = await this.create(draft, { ...made, hostId: this.hostId, cwd }, message.signal)
    if ('text' in created) return created
    // Taken back meanwhile; the Session waits for the message the user sends instead.
    if (message.signal.aborted) return { kind: 'error', text: this.translate('start.takenBack') }
    const session = this.sessions.adopt(created, made, cwd)
    await this.show?.(draft, session)
    this.choose(draft, undefined)
    this.origins.set(draft, undefined)
    this.forget(draft)
    await this.send(session, message)
    return { kind: 'success' }
  }

  /** What the chosen agent takes along; one that cannot starts afresh, which the interface says beforehand. */
  private originOf(draft: SessionId, agent: AgentId): Origin | undefined {
    const origin = this.origins.current.getSnapshot().get(draft)
    if (origin === undefined) return undefined
    const source = this.sessions.entries.getSnapshot().get(sessionOf(origin.ref))
    if (!canGoOnFrom(this.agentOf(agent), source)) return undefined
    const { ref, until } = origin
    return { ref, ...until === undefined ? {} : { until } }
  }

  private async create(
    draft: SessionId, input: Omit<CreateInput, 'operationId'>, signal: AbortSignal,
  ): Promise<SessionRef | (SubmitOutcome & { readonly text: string })> {
    const key = JSON.stringify(input)
    const known = this.attempts.get(draft)
    if (known !== undefined && known.key !== key) void this.putAway(known)
    const attempt = known?.key === key ? known : { key, operationId: brandString<OperationId>(randomUUID()) }
    this.attempts.set(draft, attempt)
    storeMap(ATTEMPTS_KEY, this.attempts)
    const { oaConversation } = this.ctx.remote
    const request = { ...input, operationId: attempt.operationId }
    const first = await oaConversation.create(request, signal)
    if (first.ok) return first.value
    const failure: string = first.error.code
    if (failure !== UNTRUSTED) {
      if (NEVER_MADE.has(failure)) this.forget(draft)
      return { kind: 'error', text: explain(first.error, this.translate) }
    }
    const { hostId, agentId, cwd } = input
    try {
      const subject = { query: { hostId, agentId, cwd }, agent: this.agentOf(agentId)?.label ?? agentId }
      const ask = inConversation(this.ctx, draft, this.translate, signal)
      const isTrusted = await askTrust(this.ctx, subject, ask, this.translate, signal)
      if (!isTrusted) {
        this.forget(draft)
        return { kind: 'error', text: this.translate('trust.refused') }
      }
    } catch (error) {
      return { kind: 'error', text: errorMessage(error) }
    }
    const second = await oaConversation.create(request, signal)
    return second.ok ? second.value : { kind: 'error', text: explain(second.error, this.translate) }
  }

  private forget(draft: SessionId): void {
    this.attempts.delete(draft)
    storeMap(ATTEMPTS_KEY, this.attempts)
  }

  /**
   * An earlier try with other settings may have made a Session nobody saw. Asking once more under its id finds it, and
   * it goes to the archive rather than staying in the list without a message.
   */
  private async putAway({ key, operationId }: Attempt): Promise<void> {
    const { oaConversation, oaSessionIndex } = this.ctx.remote
    const made = await oaConversation.create({ ...JSON.parse(key) as Omit<CreateInput, 'operationId'>, operationId })
    const archived = made.ok ? await oaSessionIndex.archive(made.value) : made
    if (!archived.ok) console.warn('[agent-sessions] an earlier try could not be put away', archived.error)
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
