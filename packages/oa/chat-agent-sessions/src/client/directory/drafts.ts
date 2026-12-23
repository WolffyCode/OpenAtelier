/**
 * Conversations not started yet that an agent of the directory will start. The user writes in a blank DSH conversation;
 * the agent's Session is made when the first message leaves, and the tab then shows that Session.
 */
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { Context } from '@deepseek-ai/cordis'
import type { SubmissionHandle } from '@deepseek-ai/dsh-api-session-controller/client'
import type { ComposerMessage, SubmitOutcome } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { RemoteError, type RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { AgentEntry, AgentId, CommandsQuery, ConfigOption, CreateInput, HostId, OperationId, OptionsQuery, Origin, SessionEntry, SessionRef } from '@openatelier/agent-contracts/public'
import type { AgentChoice, ShowStarted } from '../service.ts'
import type { AgentSessions, DraftSpeaker } from '../source.ts'
import { explain, NEVER_MADE, type Translate } from '../errors.ts'
import { storedMap, storeMap } from '../stored.ts'
import { refusalOf } from './images.ts'
import { DraftOffers, notOffered, stillOffered } from './offers.ts'
import { canGoOnFrom, OriginStore, sessionOf } from './origins.ts'

declare module '@deepseek-ai/dsh-api-session-controller/client' {
  interface SessionReferenceSourceMap {
    /** A Session just made for a draft, until its first message was sent. */
    oaAgentDraft: unknown
  }
}

/** Longer than a creation takes. A Session that changed later than this was used by someone. */
const CREATION_MS = 60_000
/** How long reading what such a Session holds may take; without an answer it stays. */
const READ_MS = 10_000

/** A creation whose answer has not come: what was asked for, and the id that keeps it one Session. */
interface Attempt { readonly key: string; readonly operationId: OperationId; readonly at: number }

const CHOICES_KEY = 'oa.agent-choices'
const ATTEMPTS_KEY = 'oa.agent-attempts'

type Choices = ReadonlyMap<SessionId, AgentChoice>

/** The agent chosen per blank conversation, and starting it with the first message. */
export class AgentDrafts implements DraftSpeaker {
  /** Outlives a reload, as the text it was made for does. */
  readonly choices = createSnapshotStore<Choices>(storedMap(CHOICES_KEY))
  /** The earlier conversations blank ones go on from. */
  readonly origins = new OriginStore()
  readonly offers: DraftOffers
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
   * @param nameOf - what the interface calls a switch.
   */
  constructor(
    private readonly ctx: Context, private readonly hostId: HostId, private readonly sessions: AgentSessions,
    private readonly translate: Translate, private readonly agentOf: (agent: AgentId) => AgentEntry | undefined,
    private readonly nameOf: (option: ConfigOption) => string,
  ) {
    this.offers = new DraftOffers(ctx, draft => this.optionsQueryOf(draft))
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
    const before = this.choices.getSnapshot().get(draft)
    const next = new Map(this.choices.getSnapshot())
    if (choice === undefined) {
      next.delete(draft)
      this.ctx.conversation.senders.set(draft, undefined)
    } else {
      next.set(draft, choice)
      this.takeMessages(draft)
    }
    this.choices.set(next)
    // Asking again starts the connection's command, and with it what the directory runs at each start.
    const isOther = before?.agentId !== choice?.agentId || before?.supplierId !== choice?.supplierId
    if (isOther) this.sessions.commands.changed(draft)
    storeMap(CHOICES_KEY, next)
  }

  choiceOf(draft: SessionId): AgentChoice | undefined {
    return this.choices.getSnapshot().get(draft)
  }

  /** See `AgentSessionsService.copyDraft`. */
  async copy(from: SessionId, to: SessionId): Promise<Pick<AgentChoice, 'personaId' | 'config'>> {
    const choice = this.choiceOf(from)
    this.choose(to, choice)
    this.origins.set(to, this.origins.current.getSnapshot().get(from))
    const { personaId, config = [] } = choice ?? {}
    if (choice === undefined || (personaId === undefined && config.length === 0)) return {}
    return notOffered(choice, await this.offers.of(to))
  }

  /**
   * Take out of a choice what its directory or model turned out not to offer. The user set it, so they are told, and the
   * conversation starts without it only when they send again.
   */
  private dropped(draft: SessionId, chosen: AgentChoice): string | undefined {
    const offer = this.offers.current.getSnapshot().get(draft)
    const { personaId, config = [] } = notOffered(chosen, offer)
    const names = [...personaId === undefined ? [] : [personaId], ...config.map(({ configId }) => this.switchName(configId))]
    if (names.length === 0) return undefined
    this.choose(draft, stillOffered(chosen, offer))
    return this.translate('start.dropped', { names: names.join(', ') })
  }

  private switchName(id: string): string {
    const option = this.offers.seen.get(id)
    return option === undefined ? id : this.nameOf(option)
  }

  queryOf(draft: SessionId): CommandsQuery | undefined {
    const choice = this.choices.getSnapshot().get(draft)
    const cwd = this.ctx.sessions.list.getSnapshot().byId[draft]?.cwd
    if (choice === undefined || cwd === undefined) return undefined
    const { agentId, supplierId } = choice
    return { hostId: this.hostId, agentId, cwd, ...supplierId === undefined ? {} : { supplierId } }
  }

  private optionsQueryOf(draft: SessionId): OptionsQuery | undefined {
    const query = this.queryOf(draft)
    if (query === undefined) return undefined
    const { modelId } = this.choices.getSnapshot().get(draft) ?? {}
    return { ...query, ...modelId === undefined ? {} : { modelId } }
  }

  /** A command sent before the Session is there starts it, as the first message does. */
  async say(draft: SessionId, line: string): Promise<RemoteResult<unknown>> {
    const outcome = await this.deliver(draft, { text: line, attachments: [], mode: 'queue', signal: new AbortController().signal })
    if (outcome.kind === 'success') return { ok: true, value: undefined }
    return { ok: false, error: new RemoteError('session/source-refused', outcome.text ?? '', {}) }
  }

  /** See `AgentSessionsService.keepDrafts`. */
  keep(kept: ReadonlySet<SessionId>): void {
    for (const draft of this.choices.getSnapshot().keys()) if (!kept.has(draft)) this.choose(draft, undefined)
    for (const draft of this.origins.current.getSnapshot().keys()) if (!kept.has(draft)) this.origins.set(draft, undefined)
    for (const draft of [...this.attempts.keys()]) if (!kept.has(draft)) this.forget(draft)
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
    const chosen = this.choices.getSnapshot().get(draft)
    const cwd = this.ctx.sessions.list.getSnapshot().byId[draft]?.cwd
    if (chosen === undefined || cwd === undefined) return { kind: 'error', text: this.translate('start.noDirectory') }
    const agent = this.agentOf(chosen.agentId)
    const supplier = agent?.suppliers.find(entry => entry.id === (chosen.supplierId ?? agent.defaults.supplierId))
    if (supplier?.problem === 'key-missing') {
      return { kind: 'error', text: this.translate('start.keyMissing', { name: supplier.label }), until: 'seen' }
    }
    if (message.attachments.some(attachment => attachment.kind === 'file')) return { kind: 'error', text: this.translate('start.filesByPath') }
    const dropped = this.dropped(draft, chosen)
    if (dropped !== undefined) return { kind: 'error', text: dropped }
    const choice = chosen
    const images = message.attachments.flatMap(({ kind, file }) => kind === 'image' ? [{ mediaType: file.type, bytes: file.size }] : [])
    const refusal = refusalOf(images, this.sessions.inputsOf(choice.agentId), this.translate)
    if (refusal !== undefined) return { kind: 'error', text: refusal }
    const origin = this.originOf(draft, choice.agentId)
    const made = { ...choice, ...origin === undefined ? {} : { origin } }
    const echo = this.showOnItsWay(draft, message)
    try {
      return await this.startWith(draft, { ...made, hostId: this.hostId, cwd }, message)
    } finally {
      // The Session shows the message itself by now, or the composer has it again.
      echo?.abandon()
    }
  }

  /** The agent takes seconds to start, and the user is to see at once that the message left. */
  private showOnItsWay(draft: SessionId, { text, attachments, mode }: ComposerMessage): SubmissionHandle | undefined {
    const images = attachments.flatMap(attachment => attachment.kind === 'image' ? [attachment] : [])
    const echo = this.ctx.sessions.binding(draft)?.session.beginSubmission({
      mode, text, attachments: images.map(({ previewUrl, file: { name }, width, height }) => ({
        type: 'image', value: {
          previewUrl, ...name === '' ? {} : { name }, ...width === undefined ? {} : { width }, ...height === undefined ? {} : { height },
        },
      })),
    })
    echo?.show()
    return echo
  }

  private async startWith(draft: SessionId, asked: Omit<CreateInput, 'operationId'>, message: ComposerMessage): Promise<SubmitOutcome> {
    const created = await this.create(draft, asked, message.signal)
    if ('text' in created) {
      // It may be a switch that could not be read, which the user can only take back once it shows.
      this.offers.lookAgain(draft)
      return created
    }
    // Taken back meanwhile; the Session waits for the message the user sends instead.
    if (message.signal.aborted) return { kind: 'error', text: this.translate('start.takenBack') }
    const { hostId: _host, cwd, ...made } = asked
    const session = this.sessions.adopt(created, made, cwd)
    // Sent before its tab is there, which so opens on the message.
    await this.send(session, message, async () => { await this.show?.(draft, session) })
    this.choose(draft, undefined)
    this.origins.set(draft, undefined)
    this.forget(draft)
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
    const attempt = known?.key === key ? known : { key, operationId: brandString<OperationId>(randomUUID()), at: Date.now() }
    // Settled before the new Session can be listed, which looks just like the one left behind.
    if (known !== undefined && known.key !== key) this.putAway(known)
    this.attempts.set(draft, attempt)
    storeMap(ATTEMPTS_KEY, this.attempts)
    const { oaConversation } = this.ctx.remote
    const request = { ...input, operationId: attempt.operationId }
    const result = await oaConversation.create(request, signal)
    if (result.ok) return result.value
    if (NEVER_MADE.has(result.error.code)) this.forget(draft)
    // The conversation looks as before, so what went wrong stays until it was read.
    return { kind: 'error', text: explain(result.error, this.translate), until: 'seen' }
  }

  private forget(draft: SessionId): void {
    this.attempts.delete(draft)
    storeMap(ATTEMPTS_KEY, this.attempts)
  }

  /**
   * An earlier try with other settings may have made a Session nobody saw. It goes to the archive when the list has
   * exactly one that can be it and that nobody used since. Asking the Host under its id would make it if it was not there.
   */
  private putAway({ key, at }: Attempt): void {
    const { agentId, cwd, supplierId, modelId, modeId } = JSON.parse(key) as Omit<CreateInput, 'operationId'>
    const isLeft = (entry: SessionEntry): boolean => {
      // What was not chosen the agent filled in itself.
      const isAsChosen = (chosen: string | undefined, used: string | undefined) => chosen === undefined || chosen === used
      const isSame = entry.agentId === agentId && entry.cwd === cwd && isAsChosen(supplierId, entry.supplierId)
        && isAsChosen(modelId, entry.modelId) && isAsChosen(modeId, entry.modeId)
      const isUnused = entry.title === '' && entry.status === 'idle' && entry.undelivered === undefined && !entry.archived
      return isSame && isUnused && entry.updatedAt >= at && entry.updatedAt <= at + CREATION_MS
    }
    const left = [...this.sessions.entries.getSnapshot().values()].filter(isLeft)
    const [found] = left
    if (found === undefined || left.length > 1) return
    void this.archiveIfEmpty(found.ref).catch((error: unknown) => {
      console.warn('[agent-sessions] an earlier try could not be put away', error)
    })
  }

  /** A message without words, such as one image, gives a conversation no title: what it holds is read instead. */
  private async archiveIfEmpty(ref: SessionRef): Promise<void> {
    const { oaConversation, oaSessionIndex } = this.ctx.remote
    const reading = new AbortController()
    const timer = setTimeout(() => { reading.abort() }, READ_MS)
    try {
      for await (const frame of oaConversation.follow(ref, {}, reading.signal)) {
        if (frame.kind !== 'baseline') continue
        const { rows, pending } = frame.page
        const isMessage = (row: (typeof rows)[number]) => row.item.kind === 'update' && row.item.update.sessionUpdate === 'user_message_chunk'
        const hasMessage = pending.length > 0 || rows.some(isMessage)
        if (hasMessage) return
        const archived = await oaSessionIndex.archive(ref)
        if (!archived.ok) throw archived.error
        return
      }
    } finally {
      clearTimeout(timer)
      reading.abort()
    }
  }

  /**
   * The message leaves from the Session's own composer, which keeps it as its draft should the agent refuse it.
   * @param show - has the tabs show the Session, which holds it from then on.
   */
  private async send(session: SessionId, { text, attachments }: ComposerMessage, show: () => Promise<void>): Promise<void> {
    await this.ctx.sessions.using(session, { source: 'oaAgentDraft', facets: { conversation: true } }, async ({ binding }) => {
      const input = this.ctx.conversation.input.for(binding.ctx)
      input.setDraft(text)
      if (attachments.length > 0) this.ctx.conversation.takeAttachments(binding, attachments)
      input.submit('queue')
      await show()
    })
  }
}
