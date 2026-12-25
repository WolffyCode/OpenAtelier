/**
 * Conversations of the agent directory as a source of DSH Sessions: their catalog rows, and the calls the conversation
 * interface makes, answered by the directory. Nothing here depends on which agent a Session belongs to.
 */
import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { RemoteStreamCarrierError } from '@deepseek-ai/dsh-api-gateway/client'
import type { ImageMediaType } from '@deepseek-ai/dsh-attachment/types'
import type {
  SessionFollowFrame, SessionHistoryRecord, SessionPage, SessionRequestId, SessionSummary, SessionWireEvent,
} from '@deepseek-ai/dsh-api-session-controller/types'
import type { SessionSource, SessionSourceCalls } from '@deepseek-ai/dsh-api-session-controller/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { MessageId as StripItemId } from '@deepseek-ai/dsh-llm/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { TodoItem } from '@deepseek-ai/dsh-tool-todo/client'
import { RemoteError, remoteErrorOf, type RemoteFailure, type RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { AgentEntry, AgentId, AgentInputs, Capability, CommandsQuery, HostId, ItemId, MessageId, Pending, QueuedMessage, Row, SessionEntry, SessionRef, Task, TurnUsage } from '@openatelier/agent-contracts/public'
import { toOaSessionId, toDshSessionId } from '@openatelier/chat-content-embedded/session-ids'
import { AgentCommands, type Speaker } from './directory/commands.ts'
import { AgentDeliveries } from './directory/deliveries.ts'
import { AgentHistory } from './directory/history.ts'
import { imageLimitsOf, refusalOf } from './directory/images.ts'
import { ConversationMarks, type Mark } from './directory/marks.ts'
import { AgentQueue, inboxOf, whenBusyOf } from './directory/queue.ts'
import { AgentReading } from './directory/reading.ts'
import { AgentStates } from './directory/states.ts'
import { explained, type Translate } from './errors.ts'
import { AgentTasks, isTaskSession } from './tasks/tasks.ts'
import type { AgentChoice } from './service.ts'
import { AgentChanges } from './transcript/turn-changes.ts'
import {
  earlierTurns, FIRST_WINDOW, RowTranscript, type AnsweredTurn, type TranscriptChange, type TranscriptContext, type TranscriptStart,
} from './transcript/transcript.ts'

/** Answers for the commands of a blank conversation an agent of the directory will start. */
export type DraftSpeaker = Pick<Speaker, 'queryOf' | 'say'> & {
  /** What was chosen for a blank conversation; undefined for one DSH starts. */
  choiceOf(draft: SessionId): AgentChoice | undefined
}

/** Open requests of one conversation, as the last frame of its stream listed them. */
export type PendingSink = (session: SessionId, ref: SessionRef, requests: readonly Pending[]) => void

/**
 * The DSH endpoints an agent's Session answers here, by the action it has to report for each. Any other one is refused.
 * Nothing is uploaded for it, but the composer takes images and files only where uploads are allowed.
 */
const ENDPOINTS: Partial<Record<Capability, readonly string[]>> = {
  send: ['session/prompt', 'fileUploads/upload'], cancel: ['session/cancel'], rename: ['session/rename'],
  archive: ['workspace/archiveSession'],
}

const BUSY: ReadonlySet<SessionEntry['status']> = new Set(['running', 'needs-input'])

/** A catalog row and what it was made from. */
interface ToldRow {
  readonly entry: SessionEntry
  readonly queue: readonly QueuedMessage[] | undefined
  readonly todos: readonly TodoItem[] | undefined
  readonly inputs: AgentInputs | undefined
  readonly row: SessionSummary
}

const TOKENS = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 })

/** What is shown of a conversation, in DSH's numbers and the directory's. */
interface ConversationWindow {
  /** Seq of the last event told. */
  cursor: number
  start: TranscriptStart
  hasEarlier: boolean
  oldest: ItemId | undefined
}

function oldestOf(rows: readonly Row[]): ItemId | undefined {
  return rows.toSorted((left, right) => left.order - right.order)[0]?.id
}

function recordOf(event: SessionWireEvent): SessionHistoryRecord {
  return { type: 'event', event }
}

const BASE64_CHARACTERS = 4
const BASE64_BYTES = 3

/** Decoded length of base64 content. */
function bytesOf(data: string): number {
  return Math.floor(data.length / BASE64_CHARACTERS * BASE64_BYTES) - (/=*$/u.exec(data)?.[0].length ?? 0)
}

function unsupported(): RemoteResult<never> {
  return { ok: false, error: new RemoteError('gateway/internal', 'The agent does not offer this action', {}) }
}

/** The directory's Sessions that DSH does not hold, addressed by their OpenAtelier id. */
export class AgentSessions implements SessionSource {
  readonly rows = createSnapshotStore<readonly SessionSummary[]>([])
  /** The directory's own description of each Session. */
  readonly entries = createSnapshotStore<ReadonlyMap<SessionId, SessionEntry>>(new Map())
  /** What each Session answers, as DSH's access checks ask it; its interface leaves out the controls of the rest. */
  readonly grants = createSnapshotStore<ReadonlyMap<SessionId, ReadonlySet<string>>>(new Map())
  /** Sessions made here that the index has not listed yet. */
  private readonly adopted = new Map<SessionId, SessionEntry>()
  private readonly queue: AgentQueue
  private readonly marks = new ConversationMarks()
  private readonly plans = new Map<SessionId, readonly TodoItem[]>()
  private readonly told = new Map<SessionId, ToldRow>()
  private mark = Date.now()
  /** Requests by the message they became, kept until the row that carries the message was told. */
  private readonly requests = new Map<MessageId, SessionRequestId>()
  /** Sends whose receipt has not come yet; rows wait for it, so a message never shows without its request. */
  private readonly sending = new Map<SessionId, Promise<unknown>>()
  /** Messages whose arrival is not certain. */
  readonly deliveries: AgentDeliveries
  /** What holds now for each followed conversation. */
  readonly states: AgentStates
  /** The newest answered turn of each followed conversation, unless its sign-in or key was refused since. */
  readonly answered = createSnapshotStore<ReadonlyMap<SessionId, AnsweredTurn>>(new Map())
  /** What turns used, by the reply that closed each. */
  readonly usages = createSnapshotStore<ReadonlyMap<string, TurnUsage>>(new Map())
  readonly reading: AgentReading
  /** The user's messages, and going back to one. */
  readonly history: AgentHistory
  /** What finished turns changed in files. */
  readonly changes = new AgentChanges(id => this.owns(id))
  /** Subagents and background commands, and the subagents looked at. */
  readonly tasks: AgentTasks

  /**
   * @param ctx - scope with the directory's Remote namespaces mounted.
   * @param hostId - Host the directory belongs to.
   * @param publishPending - receives the open requests of each followed conversation.
   * @param translate - copy of this package.
   * @param agentOf - an agent of the catalog, undefined for one it does not list.
   */
  constructor(
    private readonly ctx: Context, private readonly hostId: HostId, private readonly publishPending: PendingSink,
    private readonly translate: Translate, private readonly agentOf: (agent: AgentId) => AgentEntry | undefined,
  ) {
    const refOf = (id: SessionId): SessionRef => this.refOf(id)
    this.deliveries = new AgentDeliveries(ctx, refOf, translate)
    this.states = new AgentStates(ctx, refOf, translate)
    this.reading = new AgentReading(ctx, refOf)
    this.history = new AgentHistory(ctx, refOf, translate, this.marks)
    this.tasks = new AgentTasks(ctx, refOf, translate)
    this.commands = new AgentCommands(ctx, {
      queryOf: id => this.queryOf(id), reportedOf: id => this.states.current.getSnapshot().get(id)?.commands,
      say: (id, line) => this.say(id, line),
    }, translate)
    this.queue = new AgentQueue(ctx, refOf, id => this.states.current.getSnapshot().get(id), translate)
  }

  /** What an agent takes beyond text, undefined for one the catalog does not list. */
  inputsOf(agent: AgentId): AgentInputs | undefined {
    return this.agentOf(agent)?.inputs
  }

  /**
   * Take in the directory's Sessions as they stand now.
   * @param listed - every Session of the index that DSH does not open itself.
   */
  update(listed: readonly SessionEntry[]): void {
    const entries = new Map(listed.map(entry => [toDshSessionId(entry.ref.id), entry]))
    for (const [id, entry] of this.adopted) {
      if (entries.has(id)) this.adopted.delete(id)
      else entries.set(id, entry)
    }
    this.listed = entries
    this.publish()
    for (const [id, { undelivered }] of entries) this.deliveries.listedAs(id, undelivered)
  }

  /**
   * List a Session just made, so it can be opened before the index tells of it.
   * @param ref - the Session.
   * @param choice - what it was made with.
   * @param cwd - its directory.
   * @returns its id in `ctx.sessions`.
   */
  adopt(ref: SessionRef, choice: AgentChoice & Pick<SessionEntry, 'origin'>, cwd: string): SessionId {
    const id = toDshSessionId(ref.id)
    if (this.listed.has(id)) return id
    const now = Date.now()
    const entry: SessionEntry = {
      ...choice, ref, cwd, title: '', updatedAt: now, lastPromptAt: now, archived: false, unread: false, reachable: true, status: 'idle',
      recovery: 'ready', actions: ['follow', 'send'],
    }
    this.adopted.set(id, entry)
    this.listed = new Map(this.listed).set(id, entry)
    this.publish()
    return id
  }

  /** See `AgentSessionsService.startingSettingsOf`. */
  startingSettingsOf(session: SessionId): AgentChoice | undefined {
    const settings = this.settingsOf(session)
    if (settings === undefined) return undefined
    const { agentId, modeId, personaId } = settings
    const { availability, defaults, suppliers } = this.agentOf(agentId) ?? { availability: 'loading', defaults: {}, suppliers: [] }
    const isUnknown = availability !== 'ready' && defaults.isSupplierSet === undefined
    if (defaults.isSupplierSet !== true && !isUnknown) return settings
    // While it is not known which connection the Host sets, none is named: the other conversation's may be the wrong account.
    const { supplierId } = isUnknown ? {} : defaults
    const supplier = suppliers.find(({ id }) => id === supplierId)
    const model = supplier?.models.find(({ id }) => id === supplier.defaultModelId)
    return {
      agentId, ...supplierId === undefined ? {} : { supplierId }, ...model === undefined ? {} : { modelId: model.id },
      ...model?.defaultStrengthId === undefined ? {} : { strengthId: model.defaultStrengthId },
      ...modeId === undefined ? {} : { modeId }, ...personaId === undefined ? {} : { personaId },
    }
  }

  /** See `AgentSessionsService.settingsOf`. */
  settingsOf(session: SessionId): AgentChoice | undefined {
    const entry = this.entries.getSnapshot().get(session)
    if (entry === undefined) return this.drafts?.choiceOf(session)
    const { agentId, supplierId, modelId, modeId } = entry
    // Only an open conversation tells these.
    const { config, personaId, fallbackModelIds } = this.states.current.getSnapshot().get(session) ?? {}
    const strength = config?.find(option => option.category === 'thought_level')
    return {
      agentId, ...supplierId === undefined ? {} : { supplierId }, ...modelId === undefined ? {} : { modelId },
      ...modeId === undefined ? {} : { modeId }, ...strength?.type === 'select' ? { strengthId: strength.currentValue } : {},
      ...personaId === undefined ? {} : { personaId }, ...fallbackModelIds === undefined ? {} : { fallbackModelIds },
    }
  }

  /**
   * List a subagent's conversation so it can be shown.
   * @param owner - the conversation it belongs to.
   * @param task - the subagent.
   * @returns its id in `ctx.sessions`.
   */
  openTask(owner: SessionId, task: Pick<Task, 'id' | 'title' | 'startedAt'>): SessionId {
    const id = this.tasks.open(owner, task)
    this.publish()
    return id
  }

  /** The directory's Sessions as last told, without the subagents looked at. */
  private listed: ReadonlyMap<SessionId, SessionEntry> = new Map()

  private publish(): void {
    const entries = new Map([...this.listed, ...this.tasks.entriesOf(this.listed, this.states.current.getSnapshot())])
    this.entries.set(entries)
    this.reading.update(this.listed)
    this.grants.set(new Map([...entries].map(([id, { actions }]) =>
      [id, new Set(actions.flatMap(action => ENDPOINTS[action] ?? []))])))
    this.rows.set([...entries].map(([id, entry]) => this.rowOf(id, entry)))
  }

  /** The Session's row, the same object until something in it changed. */
  private rowOf(sessionId: SessionId, entry: SessionEntry): SessionSummary {
    const todos = this.plans.get(sessionId)
    const { queue } = this.states.current.getSnapshot().get(sessionId) ?? {}
    const known = this.told.get(sessionId)
    const inputs = this.inputsOf(entry.agentId)
    if (known?.entry === entry && known.todos === todos && known.queue === queue && known.inputs === inputs) return known.row
    // The composer checks images against these while they are added.
    const imageLimits = inputs === undefined ? undefined : imageLimitsOf(inputs)
    const owner = entry.parent ? toDshSessionId(entry.parent.id) : this.tasks.opened.getSnapshot().get(sessionId)?.owner
    const row: SessionSummary = {
      ...owner === undefined ? {} : { origin: 'subagent', parentSessionId: owner },
      sessionId, agentAvailable: entry.reachable, updatedAt: entry.updatedAt, running: BUSY.has(entry.status), blank: false, cwd: entry.cwd,
      projections: {
        kind: 'sequenced', asOfSeq: this.nextMark(),
        values: {
          ...entry.title === '' ? {} : { title: entry.title },
          sessionListMetadata: { blank: false, lastPromptAt: entry.lastPromptAt ?? null }, ...todos === undefined ? {} : { todos },
          ...imageLimits === undefined ? {} : { imageLimits },
          ...queue === undefined ? {} : { inbox: inboxOf(queue, message => this.requests.get(message)) },
        },
      },
    }
    this.told.set(sessionId, { entry, todos, queue, inputs, row })
    return row
  }

  /** Projection values are ordered by a mark that only grows, across a reload of the window too. */
  private nextMark(): number {
    this.mark += 1
    return this.mark
  }

  /** The queue and what runs are part of the rows and the commands are asked for, so a change of these is passed on. */
  private takeState(sessionId: SessionId, take: () => void): void {
    const now = () => this.states.current.getSnapshot().get(sessionId)
    const before = now()
    take()
    const isRowChanged = now()?.queue !== before?.queue || now()?.tasks !== before?.tasks || isTaskSession(sessionId)
    if (isRowChanged) this.publish()
    if (now()?.commands !== before?.commands) this.commands.changed(sessionId)
  }

  /** The agent's to-do list is the last one any row carries. */
  private takePlan(sessionId: SessionId, rows: readonly Row[]): void {
    const plan = rows.findLast(row => row.item.kind === 'update' && row.item.update.sessionUpdate === 'plan')
    if (plan?.item.kind !== 'update' || plan.item.update.sessionUpdate !== 'plan') return
    this.plans.set(sessionId, plan.item.update.entries.map(({ content, status }) => ({ content, status })))
    this.publish()
  }

  owns(sessionId: SessionId): boolean {
    return this.entries.getSnapshot().has(sessionId)
  }

  /** The blank conversations an agent of the directory will start, which take its commands already. */
  private drafts: DraftSpeaker | undefined

  readonly commands: AgentCommands

  /** Have the commands of blank conversations answered for by what starts them. */
  speakForDrafts(drafts: DraftSpeaker): void {
    this.drafts = drafts
  }

  offersCommands(sessionId: SessionId): boolean {
    return this.drafts?.queryOf(sessionId) !== undefined
  }

  private queryOf(sessionId: SessionId): CommandsQuery | undefined {
    const entry = this.entries.getSnapshot().get(sessionId)
    if (entry === undefined) return this.drafts?.queryOf(sessionId)
    const { agentId, cwd, supplierId } = entry
    return { hostId: this.hostId, agentId, cwd, ...supplierId === undefined ? {} : { supplierId } }
  }

  /** Send a line as the user's message, starting the conversation with it when it has not started. */
  say(sessionId: SessionId, line: string): Promise<RemoteResult<unknown>> {
    if (!this.owns(sessionId) && this.drafts !== undefined) return this.drafts.say(sessionId, line)
    const requestId = brandString<SessionRequestId>(randomUUID())
    return this.session.prompt({ sessionId, requestId, content: [{ type: 'text', text: line }], mode: 'queue' })
  }

  readonly session: SessionSourceCalls = {
    follow: ({ address }, signal) => this.follow(address.kind === 'session' ? address.sessionId : address.childSessionId, signal),
    page: ({ address }, signal) => this.earlier(address.kind === 'session' ? address.sessionId : address.childSessionId, signal),
    projections: () => Promise.resolve({ ok: true, value: null }),
    prompt: async ({ sessionId, requestId, content, mode }, signal) => {
      const text = content.flatMap(part => part.type === 'text' ? [part.text] : []).join('\n')
      const attachments = content.flatMap(part => part.type === 'image' ? [{ type: part.type, data: part.data, mimeType: part.mediaType }] : [])
      const entry = this.entries.getSnapshot().get(sessionId)
      const inputs = entry === undefined ? undefined : this.inputsOf(entry.agentId)
      const images = attachments.map(({ data, mimeType }) => ({ mediaType: mimeType, bytes: bytesOf(data) }))
      const refusal = refusalOf(images, inputs, this.translate)
      if (refusal !== undefined) return { ok: false, error: new RemoteError('session/source-refused', refusal, {}) }
      const whenBusy = whenBusyOf(entry, mode)
      const sent = this.deliveries.send(sessionId, requestId, { text, attachments, whenBusy }, signal).then((result) => {
        if (result.ok) this.requests.set(result.value, requestId)
        return result
      })
      this.sending.set(sessionId, sent)
      try {
        const result = await sent
        return result.ok ? { ok: true, value: { accepted: true } } : result
      } finally {
        if (this.sending.get(sessionId) === sent) this.sending.delete(sessionId)
      }
    },
    cancel: async ({ sessionId }) => {
      const result = await this.ctx.remote.oaConversation.cancel(this.refOf(sessionId))
      return result.ok ? { ok: true, value: { accepted: true } } : this.refused(result.error)
    },
    rename: async ({ sessionId, title }) => {
      const result = await this.ctx.remote.oaSessionIndex.rename(this.refOf(sessionId), title)
      return result.ok ? { ok: true, value: { title, seq: this.nextMark() } } : this.refused(result.error)
    },
    updateQueue: async ({ sessionId, itemId, action }) => {
      if (!this.owns(sessionId)) return unsupported()
      try {
        await this.queue.update(sessionId, itemId, action)
      } catch (error) {
        const failure = remoteErrorOf(error)
        if (failure === undefined) throw error
        return { ok: false, error: failure }
      }
      return { ok: true, value: { accepted: true } }
    },
    // An image is named by its address; the directory hands out only those the conversation showed.
    attachment: async ({ sessionId, attachment }) => {
      const result = await this.ctx.remote.oaConversation.image(this.refOf(sessionId), attachment.attachmentId)
      if (!result.ok) return this.refused(result.error)
      const { data, mimeType } = result.value
      return { ok: true, value: { data, attachment: { ...attachment, mediaType: mimeType as ImageMediaType, bytes: bytesOf(data) } } }
    },
  }

  /** Have the first waiting message go out now, after the turn it waited for was stopped. */
  async sendWaiting(sessionId: SessionId): Promise<void> {
    const [first] = this.states.current.getSnapshot().get(sessionId)?.queue ?? []
    if (first !== undefined) await this.queue.update(sessionId, brandString<StripItemId>(first.messageId), { kind: 'steer' })
  }

  /** Release a linked Session in place. Its index update supplies the new tree. */
  async detach(sessionId: SessionId): Promise<void> {
    const result = await this.ctx.remote.oaSessionIndex.detach(this.refOf(sessionId))
    if (!result.ok) throw explained(result.error, this.translate)
  }

  readonly archive = {
    isRunning: (sessionId: SessionId): boolean => {
      const status = this.entries.getSnapshot().get(sessionId)?.status
      return status === 'running' || status === 'needs-input'
    },
    setArchived: (sessionId: SessionId, archived: boolean): Promise<void> => this.setArchived(sessionId, archived),
  }

  /** Put a Session away or bring it back; the index tells when it happened. A subagent is never put away for its owner. */
  async setArchived(sessionId: SessionId, archived: boolean): Promise<void> {
    const { oaSessionIndex } = this.ctx.remote
    const ref: SessionRef = { hostId: this.hostId, id: toOaSessionId(sessionId) }
    const result = await (archived ? oaSessionIndex.archive(ref) : oaSessionIndex.unarchive(ref))
    if (!result.ok) throw explained(result.error, this.translate)
  }

  private refused(error: RemoteFailure): RemoteResult<never> {
    return { ok: false, error: explained(error, this.translate) }
  }

  /** The directory's reference of a conversation; a subagent's belongs to the conversation it works for. */
  refOf(sessionId: SessionId): SessionRef {
    return { hostId: this.hostId, id: toOaSessionId(this.tasks.opened.getSnapshot().get(sessionId)?.owner ?? sessionId) }
  }

  private contextOf(sessionId: SessionId): TranscriptContext {
    const entry = this.entries.getSnapshot().get(sessionId)
    // The next message starts these agents anew, which ends more than the user would expect of it.
    const thenSend = (key: 'turn.keyRefused' | 'turn.usageLimit') =>
      this.translate('turn.thenSend', { said: this.translate(key) })
    return {
      model: { provider: entry?.supplierId ?? entry?.agentId ?? '', model: entry?.modelId ?? '' },
      requestOf: message => this.requests.get(message),
      now: () => Date.now(),
      changed: (seq, turn, changes) => { this.changes.record(sessionId, seq, { turn, cwd: entry?.cwd ?? '', changes }) },
      origin: this.originOf(entry),
      changesAfter: message => this.marks.after(sessionId, message).map(mark => this.saidOf(mark)),
      isTask: isTaskSession(sessionId),
      childUpdate: (child, status) => {
        const opens = toDshSessionId(child.id)
        const title = this.entries.getSnapshot().get(opens)?.title || this.translate('origin.untitled')
        return { opens, title: this.translate(`child.${status}`, { title }) }
      },
      taskStartedAt: this.tasks.opened.getSnapshot().get(sessionId)?.startedAt,
      words: {
        truncated: this.translate('tool.truncated'), denied: this.translate('tool.denied'), stopped: this.translate('tool.stopped'),
      },
      failures: {
        // What is missing is said in the composer's place, or by the button beside this.
        'login-required': this.translate('turn.kept'), 'key-refused': thenSend('turn.keyRefused'),
        'rate-limited': this.translate('turn.rateLimited'), 'usage-limit': thenSend('turn.usageLimit'), 'service-error': this.translate('turn.serviceError'),
        'context-full': this.translate('turn.contextFull'), timeout: this.translate('turn.timeout'), disconnected: this.translate('turn.disconnected'),
        // The row says already that the turn failed, and nothing more is known but the original words.
        'turn-failed': '',
      },
      unexplained: { afterWords: this.translate('turn.reasonAbove'), alone: this.translate('turn.noReason') },
      retried: this.translate('turn.retried'),
      compaction: {
        running: this.translate('compaction.running'), done: this.translate('compaction.done'),
        stopped: this.translate('compaction.stopped'), failed: this.translate('compaction.failed'),
        sizes: (before, after) => before === undefined || after === undefined ? '' : this.translate('compaction.sizes', {
          before: TOKENS.format(before), after: TOKENS.format(after),
        }),
      },
    }
  }

  private saidOf(mark: Mark): ReturnType<TranscriptContext['changesAfter']>[number] {
    if (mark.kind === 'model') return { divider: 'model', title: this.translate('change.model', { model: mark.model }) }
    const title = this.translate(mark.withFiles ? 'change.rewindFiles' : 'change.rewind', { turns: String(mark.turns) })
    return { divider: 'rewind', title }
  }

  /** Give an open conversation other settings; its transcript says from where on it has another model. */
  async configure(session: SessionId, choice: AgentChoice): Promise<void> {
    const modelOf = () => {
      const option = this.states.current.getSnapshot().get(session)?.config?.find(({ category }) => category === 'model')
      return option?.type === 'select' ? option : undefined
    }
    const before = modelOf()
    const last = this.history.prompts.getSnapshot().get(session)?.at(-1)
    const chosen = before?.options.find(({ value }) => value === choice.modelId)
    const isAnother = chosen !== undefined && chosen.value !== before?.currentValue
    const unmark = isAnother && last !== undefined
      ? this.marks.add(session, { kind: 'model', after: last.id, model: chosen.name }) : undefined
    try {
      await this.states.configure(session, choice)
    } finally {
      if (modelOf()?.currentValue !== choice.modelId) unmark?.()
    }
  }

  /** The line below the first message of a conversation that goes on from another one. */
  private originOf(entry: SessionEntry | undefined): TranscriptContext['origin'] {
    if (entry?.origin === undefined) return undefined
    const session = toDshSessionId(entry.origin.ref.id)
    const title = this.listed.get(session)?.title
    if (title === undefined) return { title: this.translate('origin.gone') }
    return { title: this.translate('origin.line', { title: title === '' ? this.translate('origin.untitled') : title }), session }
  }

  /** The open window of each conversation: its end, and its oldest row, before which earlier turns are loaded. */
  private readonly windows = new Map<SessionId, ConversationWindow>()

  private async earlier(sessionId: SessionId, signal: AbortSignal | undefined): Promise<RemoteResult<SessionPage>> {
    const window = this.windows.get(sessionId)
    if (window?.oldest === undefined || !window.hasEarlier) return { ok: true, value: { records: [], hasMore: false } }
    const result = await this.ctx.remote.oaConversation.earlier(this.refOf(sessionId), window.oldest, signal)
    if (!result.ok) return this.refused(result.error)
    const { rows, hasEarlier } = result.value
    this.history.take(sessionId, rows)
    const { events, start, usages } = earlierTurns(this.contextOf(sessionId), rows, window.start, !hasEarlier)
    this.takeUsages(usages)
    Object.assign(window, { start, hasEarlier, oldest: oldestOf(rows) ?? window.oldest })
    return { ok: true, value: { records: events.map(recordOf), hasMore: hasEarlier } }
  }

  private async *follow(sessionId: SessionId, signal: AbortSignal | undefined): AsyncGenerator<SessionFollowFrame> {
    const ref = this.refOf(sessionId)
    const task = this.tasks.opened.getSnapshot().get(sessionId)
    const { oaConversation } = this.ctx.remote
    let transcript: RowTranscript | undefined
    this.deliveries.opened(sessionId)
    try {
      const frames = task === undefined ? oaConversation.follow(ref, {}, signal) : oaConversation.followTask(ref, task.taskId, {}, signal)
      for await (const frame of frames) {
        // Rows are told only once every message sent from here is known by its request.
        await this.sending.get(sessionId)?.catch(() => undefined)
        switch (frame.kind) {
          case 'baseline': {
            // A log opens once; the directory's later windows replace this one through a new opening.
            if (transcript !== undefined) throw new RemoteStreamCarrierError('The conversation started a new window')
            const { rows, hasEarlier } = frame.page
            const next = (this.windows.get(sessionId)?.cursor ?? -1) + 1
            // DSH takes a window without events only where a log begins; any other one leaves room for earlier turns.
            const start = { ...FIRST_WINDOW, seq: rows.length === 0 ? next : Math.max(next, FIRST_WINDOW.seq) }
            transcript = new RowTranscript(this.contextOf(sessionId), start, !hasEarlier)
            const { events, cursor, assistantStream } = transcript.open(frame.page)
            this.windows.set(sessionId, { cursor, start, hasEarlier, oldest: oldestOf(rows) })
            this.publishPending(sessionId, ref, frame.page.pending)
            this.takeState(sessionId, () => { this.states.set(sessionId, frame.page.state) })
            this.takePlan(sessionId, rows)
            this.takeAnswered(sessionId, transcript.answeredTurn)
            this.takeUsages(transcript.usages)
            this.history.take(sessionId, rows, true)
            yield {
              type: 'snapshot', cursor, assistantStream, hasMore: hasEarlier,
              header: { version: 0, id: sessionId, createdAt: 0, isSeeded: false },
              records: events.map(recordOf),
              projections: { asOfSeq: cursor, values: {} },
            }
            break
          }
          case 'upsert':
            this.takePlan(sessionId, [frame.row])
            this.history.take(sessionId, [frame.row])
            if (frame.row.item.kind === 'error' && frame.row.item.code === 'login-required') this.lookAtAccount(sessionId)
            if (transcript !== undefined) {
              const change = transcript.upsert(frame.row)
              this.takeUsages(transcript.usages)
              this.takeAnswered(sessionId, transcript.answeredTurn)
              yield* this.tell(sessionId, change)
            }
            break
          case 'retire':
            throw new RemoteStreamCarrierError('The conversation took rows back')
          case 'pending':
            this.publishPending(sessionId, ref, frame.requests)
            break
          case 'state':
            this.takeState(sessionId, () => { this.states.merge(sessionId, frame.state) })
            if (transcript !== undefined) {
              const change = transcript.state(frame.state)
              this.takeAnswered(sessionId, transcript.answeredTurn)
              yield* this.tell(sessionId, change)
            }
            break
        }
      }
    } finally {
      this.changes.forget(sessionId)
      this.publishPending(sessionId, ref, [])
      this.states.set(sessionId, undefined)
      this.takeAnswered(sessionId, undefined)
    }
  }

  /** A turn was refused for want of a sign-in, of which the catalog knows nothing yet when it was looked up before. */
  private lookAtAccount(sessionId: SessionId): void {
    const agentId = this.entries.getSnapshot().get(sessionId)?.agentId
    if (agentId === undefined) return
    void this.ctx.remote.oaAgentCatalog.recheck({ hostId: this.hostId, agentId }).then((result) => {
      if (!result.ok) console.warn('[agent-sessions] the account was not looked at again', result.error)
    })
  }

  /** Keeps the connection the turn ran on, since another one the conversation moves to is not known to work. */
  private takeAnswered(sessionId: SessionId, turn: number | undefined): void {
    const known = this.answered.getSnapshot()
    if (known.get(sessionId)?.turn === turn) return
    const answered = new Map(known)
    if (turn === undefined) answered.delete(sessionId)
    else answered.set(sessionId, { turn, supplierId: this.entries.getSnapshot().get(sessionId)?.supplierId })
    this.answered.set(answered)
  }

  private takeUsages(usages: ReadonlyMap<string, TurnUsage>): void {
    const known = this.usages.getSnapshot()
    const isKnown = [...usages].every(([reply, usage]) => known.get(reply) === usage)
    if (!isKnown) this.usages.set(new Map([...known, ...usages]))
  }

  /** Pass on what changed, or have the conversation opened again when it cannot be told as further events. */
  private *tell(sessionId: SessionId, change: TranscriptChange): Generator<SessionFollowFrame> {
    if (change === undefined) throw new RemoteStreamCarrierError('The conversation changed behind its last row')
    for (const frame of change) {
      const window = this.windows.get(sessionId)
      if (frame.type === 'event' && window !== undefined) window.cursor = frame.event.seq
      yield frame
    }
  }
}
