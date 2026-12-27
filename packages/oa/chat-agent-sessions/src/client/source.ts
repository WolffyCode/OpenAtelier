/**
 * Conversations of the agent directory as a source of DSH Sessions: their catalog rows, and the calls the conversation
 * interface makes, answered by the directory. Nothing here depends on which agent a Session belongs to.
 */
import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { NativeAttachment } from '@openatelier/agent-contracts'
import type {} from '@openatelier/backend-client/client'
import { bytesToBase64, randomUUID } from '@deepseek-ai/dsh-util-crypto'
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
import type {
  AgentEntry, AgentId, AgentInputs, Capability, CommandsQuery, ConfigOption, Destination, HostId, ItemId, MessageId, Pending,
  QueuedMessage, Row, Seat, SessionEntry, SessionRef, Task, TurnUsage,
} from '@openatelier/agent-contracts/public'
import { toOaSessionId, toDshSessionId } from '@openatelier/chat-content-embedded/session-ids'
import { AgentCommands, type Speaker } from './directory/commands.ts'
import { AgentDeliveries, type Arrived } from './directory/deliveries.ts'
import { AgentHistory } from './directory/history.ts'
import { imageLimitsOf, refusalOf } from './directory/images.ts'
import { ConversationMarks, type Mark } from './directory/marks.ts'
import { PlannedMoves } from './directory/moves.ts'
import { sendMoving } from './directory/moving-message.ts'
import { aboutOf, AgentQueue, inboxOf } from './directory/queue.ts'
import { AgentReading } from './directory/reading.ts'
import { AgentStates } from './directory/states.ts'
import { closedUp, explained, explainedFailure, type Doing, type Translate } from './errors.ts'
import { AgentTasks, isTaskSession } from './tasks/tasks.ts'
import type { AgentChoice, AgentSessionsService } from './service.ts'
import { modelName } from './turns/model-name.ts'
import { AgentChanges } from './transcript/turn-changes.ts'
import { draftOf } from './transcript/message.ts'
import type { BusyEnter } from './queue/busy-enter.ts'
import { putInComposer } from './queue/taken-back.ts'
import type { TakenBack } from './queue/QueueStrip.tsx'
import { interleaved, Signals } from './transcript/signals.ts'
import {
  earlierTurns, FIRST_WINDOW, RowTranscript, seatBefore, type TranscriptChange, type TranscriptContext,
  type TranscriptStart,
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
  /** Who the conversation was with where the window begins. */
  seat: Seat | undefined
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

/** What this window did with a conversation. `changed`: it goes on with another connection from here. */
type WindowSignal = 'moving' | 'stayed' | 'changed'

/** A refusal the composer has words of its own for; one without a message is not told twice. */
const SAID_ELSEWHERE: RemoteResult<never> = { ok: false, error: new RemoteError('session/source-refused', '', {}) }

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
  private readonly receipts = new Map<string, NativeAttachment>()
  private readonly sentFiles = new Map<MessageId, readonly NativeAttachment[]>()
  private readonly requests = new Map<MessageId, SessionRequestId>()
  /** Sends whose receipt has not come yet; rows wait for it, so a message never shows without its request. */
  private readonly sending = new Map<SessionId, Promise<RemoteResult<Arrived>>>()
  /** Messages whose arrival is not certain. */
  readonly deliveries: AgentDeliveries
  /** What holds now for each followed conversation. */
  readonly states: AgentStates
  /** What turns used, by the reply that closed each. */
  readonly usages = createSnapshotStore<ReadonlyMap<string, TurnUsage>>(new Map())
  /** Who answered each turn of the open conversations, by its number. */
  readonly authors = createSnapshotStore<ReadonlyMap<SessionId, ReadonlyMap<number, Seat>>>(new Map())
  /** Where the next message of each conversation takes it. */
  readonly moves: PlannedMoves
  /** Tells the open transcript of a conversation what this window does with it. */
  private readonly signals = new Map<SessionId, Signals<WindowSignal>>()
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
   * @param busyEnter - what Enter does while a turn runs.
   */
  constructor(
    private readonly ctx: Context, private readonly hostId: HostId, private readonly publishPending: PendingSink,
    private readonly translate: Translate, private readonly agentOf: (agent: AgentId) => AgentEntry | undefined,
    private readonly busyEnter: BusyEnter,
  ) {
    const refOf = (id: SessionId): SessionRef => this.refOf(id)
    this.deliveries = new AgentDeliveries(ctx, refOf, translate)
    this.states = new AgentStates(ctx, refOf, translate)
    this.moves = new PlannedMoves({ entryOf: id => this.entries.getSnapshot().get(id) })
    this.moves.current.subscribe(() => { this.tellMoves() })
    this.reading = new AgentReading(ctx, refOf)
    this.history = new AgentHistory(ctx, refOf, translate, this.marks)
    this.tasks = new AgentTasks(ctx, refOf, translate)
    this.commands = new AgentCommands(ctx, {
      queryOf: id => this.queryOf(id), reportedOf: id => this.states.current.getSnapshot().get(id)?.commands,
      say: (id, line) => this.say(id, line),
    }, translate)
    this.queue = new AgentQueue(ctx, refOf, translate)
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
    this.moves.refresh()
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

  /** What the queue strip says of a waiting message beside its text. */
  aboutOf(session: SessionId, message: QueuedMessage): string | undefined {
    const from = this.entries.getSnapshot().get(session)?.agentId
    return aboutOf(message, to => this.nameOf(from, to), this.translate)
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

  readonly files: NonNullable<SessionSource['files']> = {
    refusalOf: file => file.size > 50 * 1024 * 1024 ? this.translate('start.fileLimit', { name: file.name }) : undefined,
    upload: async (id, file, signal) => {
      const query = this.queryOf(id)
      if (query === undefined) throw new RemoteError('session/source-refused', this.translate('start.fileUnavailable'), {})
      const data = bytesToBase64(new Uint8Array(await file.arrayBuffer()))
      const extension = file.name.split('.').pop()?.toLowerCase()
      const media = new Map([['pdf', 'application/pdf'], ['csv', 'text/csv'], ['txt', 'text/plain'], ['json', 'application/json']])
      const mimeType = file.type || media.get(extension ?? '') || 'application/octet-stream'
      const result = await this.ctx.remote.oaAgentCatalog.upload(query, { fileName: file.name, mimeType, data }, signal)
      if (!result.ok) throw result.error
      return this.keepFile(result.value)
    },
  }

  readonly forge: AgentSessionsService['forge'] = {
    search: async (id, text, signal) => {
      const query = this.queryOf(id)
      if (!query) return { items: [], problem: 'no_remote' }
      const result = await this.ctx.remote.oaAgentCatalog.searchForge(query, text, signal)
      if (result.ok) return result.value
      const code: string = result.error.code
      return { items: [], problem: code === 'oa/unsupported' ? 'unsupported' : 'error' }
    },
    attach: (id, block) => {
      const binding = this.ctx.sessions.binding(id)
      if (!binding) return false
      const { conversation } = this.ctx
      const input = conversation.input.for(binding.ctx).state.getSnapshot()
      if (input.phase !== 'plain') return false
      for (const draftId of input.attachmentIds) {
        const known = conversation.fileReceipt(draftId)
        const item = known && this.forge.lookup(known.receiptId)
        if (item?.type === block.type && item.url === block.url) return true
      }
      const receipt = this.keepFile(block)
      const draft = conversation.restoreFile(receipt)
      if (conversation.takeAttachments(binding, [draft])) return true
      this.receipts.delete(receipt.receiptId)
      return false
    },
    lookup: (id) => {
      const block = this.receipts.get(id)
      return block?.type === 'uploaded_file' ? undefined : block
    },
  }

  private keepFile(file: NativeAttachment): Parameters<Context['conversation']['restoreFile']>[0] {
    const id = file.type === 'uploaded_file' ? file.id : randomUUID()
    const name = file.type === 'uploaded_file' ? file.fileName : file.title
    const bytes = file.type === 'uploaded_file' ? file.size : 0
    this.receipts.set(id, file)
    type Receipt = Parameters<Context['conversation']['restoreFile']>[0]
    return {
      receiptId: brandString<Receipt['receiptId']>(id),
      file: { attachmentId: brandString<Receipt['file']['attachmentId']>(id), name, bytes },
    }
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
      const inline = content.flatMap(part => part.type === 'image' ? [{ type: part.type, data: part.data, mimeType: part.mediaType }] : [])
      const entry = this.entries.getSnapshot().get(sessionId)
      const files: NativeAttachment[] = []
      for (const part of content) {
        if (part.type !== 'file') continue
        const file = this.receipts.get(part.receiptId)
        if (!file) return { ok: false, error: new RemoteError('session/source-refused', this.translate('start.fileUnavailable'), {}) }
        files.push(file)
      }
      const attachments = [...inline, ...files]
      const to = this.moves.leave(sessionId)
      const taker = to?.agentId ?? entry?.agentId
      const inputs = taker === undefined ? undefined : this.inputsOf(taker)
      const images = inline.map(({ data, mimeType }) => ({ mediaType: mimeType, bytes: bytesOf(data) }))
      const refusal = refusalOf(images, inputs, this.translate)
      if (refusal !== undefined) {
        if (to !== undefined) this.moves.stay(sessionId, to)
        return { ok: false, error: new RemoteError('session/source-refused', refusal, {}) }
      }
      // Outside a running turn the composer encodes every gesture as queue. Keep the selected behavior
      // for a turn that starts before the daemon receives this prompt.
      const hasGesture = entry !== undefined && BUSY.has(entry.status)
      const asked = hasGesture ? this.busyEnter.meantBy(mode, entry.status === 'needs-input') : this.busyEnter.current.getSnapshot()
      const withMove = hasGesture ? 'queue' : undefined
      const whenBusy = to === undefined ? asked : withMove
      const sent = this.deliveries.send(sessionId, requestId, { text, attachments, whenBusy, to }, signal).then((result) => {
        if (result.ok) {
          if (!result.value.isQueued) this.history.accept(sessionId, result.value.messageId)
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
    },
    cancel: async ({ sessionId }) => {
      const { hostId, id } = this.refOf(sessionId)
      try {
        await this.ctx.oaBackend.host(hostId).chat.cancel(id)
      } catch (error) {
        return { ok: false, error: explainedFailure(error, 'stop-turn', this.translate) }
      }
      return { ok: true, value: { accepted: true } }
    },
    rename: async ({ sessionId, title }) => {
      const { hostId, id } = this.refOf(sessionId)
      try {
        await this.ctx.oaBackend.host(hostId).agents.update(id, { name: title })
      } catch (error) {
        return { ok: false, error: explainedFailure(error, 'rename', this.translate) }
      }
      return { ok: true, value: { title, seq: this.nextMark() } }
    },
    updateQueue: async ({ sessionId, itemId, action }) => {
      if (!this.owns(sessionId)) return unsupported()
      // DSH changes the text of a message where it waits. Here it is taken back into the composer, by `takeBack`.
      if (action.kind === 'edit') return unsupported()
      try {
        if (action.kind === 'remove') await this.queue.withdraw(sessionId, itemId)
        else await this.queue.promote(sessionId, itemId, 'steer')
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
      if (!result.ok) return this.refused(result.error, 'read')
      const { data, mimeType } = result.value
      return { ok: true, value: { data, attachment: { ...attachment, mediaType: mimeType as ImageMediaType, bytes: bytesOf(data) } } }
    },
  }

  /**
   * Take in what became of a message that was to take its conversation somewhere.
   * @returns whether the composer says that it did not.
   */
  private settleMove(session: SessionId, to: Destination, result: RemoteResult<Arrived>): boolean {
    if (result.ok) {
      if (result.value.isQueued === true) this.moves.waits(session)
      else this.moves.arrive(session)
      return false
    }
    const code: string | undefined = remoteErrorOf(result.error.cause)?.code
    if (code === 'oa/not-switched') {
      this.moves.fail(session, to, result.error.message)
      return true
    }
    // Whether it moved shows in the list. If it did not, the next try takes it there.
    this.moves.stay(session, to)
    return false
  }

  /** Have the open conversations show which of them are on their way to somebody else, and their composers send what takes them there. */
  private tellMoves(): void {
    const moves = this.moves.current.getSnapshot()
    for (const [session, signals] of this.signals) {
      const isRunning = this.states.current.getSnapshot().get(session)?.turn != null
      signals.push(moves.get(session)?.phase === 'leaving' && !isRunning ? 'moving' : 'stayed')
      const binding = this.ctx.sessions.binding(session)
      const isMoving = binding !== undefined && moves.get(session)?.phase === 'chosen'
      this.ctx.conversation.senders.set(session, isMoving ? message => sendMoving(binding, message, this.ctx.conversation) : undefined)
    }
  }

  /**
   * Put a waiting message into the composer to change it there, in place of what is in it.
   * @param session - its conversation, open in this window.
   * @param itemId - the message.
   * @returns what became of it; rejects with the queue and the composer as they were.
   */
  async takeBack(session: SessionId, itemId: StripItemId): Promise<TakenBack> {
    const binding = this.ctx.sessions.binding(session)
    if (binding === undefined) throw /* plain-error: Only a strip on screen asks. */ new Error(`Session ${session} is not open`)
    let message: QueuedMessage
    try {
      message = await this.queue.withdraw(session, itemId)
    } catch (error) {
      if (remoteErrorOf(error)?.code === 'session/queue-item-not-found') return 'sent'
      throw error
    }
    this.planAgain(session, message.to)
    const draft = draftOf(message.prompt)
    await putInComposer(this.ctx, binding, draft, draft.files?.map(file => this.keepFile(file)))
    return 'taken'
  }

  /** Send a waiting message now, and the ones ahead of it first. */
  sendNow(session: SessionId, itemId: StripItemId): Promise<void> {
    return this.queue.promote(session, itemId, this.busyEnter.promotion())
  }

  /** A message taken back to be changed goes where it was to go, once it is sent again. */
  private planAgain(session: SessionId, to: QueuedMessage['to']): void {
    if (to?.supplierId === undefined || to.modelId === undefined) return
    const { agentId, supplierId, modelId, strengthId, modeId } = to
    this.moves.plan(session, {
      agentId, supplierId, modelId, ...strengthId === undefined ? {} : { strengthId }, ...modeId === undefined ? {} : { modeId },
    })
  }

  /** Who a conversation was with before the one it is with now; undefined for one that never moved. */
  formerOf(entry: SessionEntry | undefined): { readonly seat: Seat; readonly name: string } | undefined {
    const [former, now] = entry?.segments?.slice(-2) ?? []
    if (entry === undefined || former === undefined || now === undefined) return undefined
    const supplierId = former.suppliers.at(-1)?.supplierId
    const seat: Seat = { agentId: former.agentId, ...supplierId && { supplierId }, ...former.modelId && { modelId: former.modelId } }
    return { seat, name: this.nameOf(now.agentId, seat) }
  }

  /** Have the last message once more in the composer, for the one the conversation was with before. Nothing is sent. */
  async goBack(session: SessionId): Promise<void> {
    const seat = this.formerOf(this.entries.getSnapshot().get(session))?.seat
    if (seat?.supplierId === undefined || seat.modelId === undefined) return
    const { agentId, supplierId, modelId } = seat
    await this.history.copyLast(session)
    this.moves.plan(session, { agentId, supplierId, modelId })
  }

  /** Have the waiting messages go out now, in their order, after a stop held them back. */
  async sendWaiting(sessionId: SessionId): Promise<void> {
    const last = this.states.current.getSnapshot().get(sessionId)?.queue?.at(-1)
    if (last === undefined) return
    await this.sendNow(sessionId, brandString<StripItemId>(last.messageId))
  }

  /** Release a linked Session in place. Its index update supplies the new tree. */
  async detach(sessionId: SessionId): Promise<void> {
    const result = await this.ctx.remote.oaSessionIndex.detach(this.refOf(sessionId))
    if (!result.ok) throw explained(result.error, 'detach', this.translate)
  }

  readonly archive = {
    isRunning: (sessionId: SessionId): boolean => {
      const status = this.entries.getSnapshot().get(sessionId)?.status
      return status === 'running' || status === 'needs-input'
    },
    setArchived: (sessionId: SessionId, archived: boolean): Promise<void> => this.setArchived(sessionId, archived),
  }

  /** Tells whether the user has a conversation open, while the interface says. */
  isOpen: ((sessionId: SessionId) => boolean) | undefined

  /** The nearest conversations under one that are open, none of which is under another of them. */
  private openUnder(sessionId: SessionId): SessionId[] {
    const parent = toOaSessionId(sessionId)
    const children = [...this.entries.getSnapshot()].filter(([, entry]) => entry.parent?.id === parent && !entry.archived)
    return children.flatMap(([child]) => this.isOpen?.(child) === true ? [child] : this.openUnder(child))
  }

  /** Put a Session away or bring it back; the index tells when it happened. A subagent is never put away for its owner. */
  async setArchived(sessionId: SessionId, archived: boolean, doing: Doing = archived ? 'archive' : 'restore'): Promise<void> {
    const { oaSessionIndex } = this.ctx.remote
    // The daemon would put them away too: it knows nothing of what is open here.
    for (const open of archived ? this.openUnder(sessionId) : []) await this.detach(open)
    const ref: SessionRef = { hostId: this.hostId, id: toOaSessionId(sessionId) }
    const result = await (archived ? oaSessionIndex.archive(ref) : oaSessionIndex.unarchive(ref))
    if (!result.ok) throw explained(result.error, doing, this.translate)
  }

  private refused(error: RemoteFailure, doing: Doing): RemoteResult<never> {
    return { ok: false, error: explained(error, doing, this.translate) }
  }

  /** The directory's reference of a conversation; a subagent's belongs to the conversation it works for. */
  refOf(sessionId: SessionId): SessionRef {
    return { hostId: this.hostId, id: toOaSessionId(this.tasks.opened.getSnapshot().get(sessionId)?.owner ?? sessionId) }
  }

  private contextOf(sessionId: SessionId): TranscriptContext {
    const entry = this.entries.getSnapshot().get(sessionId)
    // The next message starts these agents anew, which ends more than the user would expect of it.
    const thenSend = (key: 'turn.accountRefused' | 'turn.keyRefused' | 'turn.usageLimit') =>
      this.translate('turn.thenSend', { said: this.translate(key) })
    return {
      model: { provider: entry?.supplierId ?? entry?.agentId ?? '', model: entry?.modelId ?? '' },
      filesOf: message => this.sentFiles.get(message),
      requestOf: message => this.requests.get(message),
      now: () => Date.now(),
      changed: (seq, turn, changes) => { this.changes.record(sessionId, seq, { turn, cwd: entry?.cwd ?? '', changes }) },
      origin: this.originOf(entry),
      moved: ({ from, to, itemCount, isShortened }) => {
        const icon = to && this.iconOf(to.agentId)
        const move = { ...icon === undefined ? {} : { icon }, from: this.seatName(from), to: this.seatName(to), itemCount, isShortened }
        return { title: this.moveTitle(from, to), move }
      },
      iconOf: agent => this.iconOf(agent),
      moving: () => ({ title: closedUp(this.translate('move.leaving', { name: this.takerName(sessionId) })) }),
      changesAfter: message => this.marks.after(sessionId, message).map(mark => this.saidOf(mark)),
      isTask: isTaskSession(sessionId),
      childUpdate: (event, called, child) => {
        const opens = child && toDshSessionId(child.id)
        const title = (opens && this.entries.getSnapshot().get(opens)?.title) || called || this.translate('origin.untitled')
        return { title: this.translate(`child.${event}`, { title }), ...opens === undefined ? {} : { opens } }
      },
      taskStartedAt: this.tasks.opened.getSnapshot().get(sessionId)?.startedAt,
      words: {
        truncated: this.translate('tool.truncated'), denied: this.translate('tool.denied'), stopped: this.translate('tool.stopped'),
      },
      failures: {
        'not-installed': this.translate('error.notInstalled'),
        'login-required': thenSend('turn.accountRefused'), 'key-refused': thenSend('turn.keyRefused'),
        'rate-limited': this.translate('turn.rateLimited'), 'usage-limit': thenSend('turn.usageLimit'), 'service-error': this.translate('turn.serviceError'),
        'context-full': this.translate('turn.contextFull'), timeout: this.translate('turn.timeout'), disconnected: this.translate('turn.disconnected'),
        // The row says already that the turn failed, and nothing more is known but the original words.
        'turn-failed': '',
      },
      unexplained: { afterWords: this.translate('turn.reasonAbove'), alone: this.translate('turn.noReason') },
      rejectedPlan: this.translate('planCall.rejected'),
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

  private iconOf(id: AgentId): string | undefined {
    const agent = this.agentOf(id)
    return agent?.icon ?? agent?.id
  }

  /** An agent and its model as the user knows them. */
  private seatName(seat: Seat | undefined): string {
    if (seat === undefined) return ''
    const agent = this.agentOf(seat.agentId)
    return [agent?.label ?? seat.agentId, modelName(agent, seat.modelId)].filter(Boolean).join(' ')
  }

  /** Who a conversation goes to: another agent, or another connection of its own. */
  private nameOf(from: AgentId | undefined, to: Seat | undefined): string {
    const agent = to && this.agentOf(to.agentId)
    if (to === undefined || to.agentId !== from) return agent?.label ?? ''
    const supplier = agent?.suppliers.find(({ id }) => id === to.supplierId)
    if (supplier?.official === true) return this.translate('move.official')
    return supplier?.label ?? (to.supplierId && agent?.formerSuppliers?.[to.supplierId]) ?? ''
  }

  private moveTitle(from: Seat | undefined, to: Seat | undefined): string {
    const key = to !== undefined && from?.agentId === to.agentId ? 'move.byConnection' : 'move.byAgent'
    return closedUp(this.translate(key, { name: this.nameOf(from?.agentId, to) }))
  }

  private takerName(session: SessionId): string {
    const to = this.moves.current.getSnapshot().get(session)?.to
    return this.nameOf(this.entries.getSnapshot().get(session)?.agentId, to)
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
    const name = this.changedName(session, choice, before)
    const isOnAnother = choice.supplierId !== undefined && choice.supplierId !== this.entries.getSnapshot().get(session)?.supplierId
    const delivery = this.sending.get(session)
    // A connection change restarts the process. It must not overtake a prompt already handed to it.
    if (isOnAnother && delivery) await delivery.catch(() => undefined)
    const unmark = name === undefined ? undefined : this.markModel(session, name)
    try {
      await this.states.configure(session, choice)
    } finally {
      if (modelOf()?.currentValue !== choice.modelId) unmark?.()
    }
    if (isOnAnother) this.signals.get(session)?.push('changed')
  }

  /** The send already in progress owns the boundary. Its receipt identifies the prompt before the stream renders it. */
  private markModel(session: SessionId, model: string): () => void {
    const previous = this.history.lastPrompt(session)
    const sending = this.sending.get(session)
    let cancelled = false
    let undo: (() => void) | undefined
    const record = (after: MessageId | undefined) => {
      if (cancelled || after === undefined) return
      undo = this.marks.add(session, { kind: 'model', after, model })
    }
    if (sending === undefined) record(previous)
    else void sending.then(
      (result) => { record(result.ok && !result.value.isQueued ? result.value.messageId : previous) },
      () => { record(previous) },
    )
    return () => { cancelled = true; undo?.() }
  }

  /** What a conversation goes on with from here: another model, or the same one on another connection. */
  private changedName(
    session: SessionId, { agentId, supplierId, modelId }: AgentChoice, before: Extract<ConfigOption, { type: 'select' }> | undefined,
  ): string | undefined {
    if (modelId !== undefined && modelId !== before?.currentValue) {
      return before?.options.find(({ value }) => value === modelId)?.name ?? modelName(this.agentOf(agentId), modelId)
    }
    const isOnAnother = supplierId !== undefined && supplierId !== this.entries.getSnapshot().get(session)?.supplierId
    return isOnAnother ? this.nameOf(agentId, { agentId, supplierId }) : undefined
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
    if (!result.ok) return this.refused(result.error, 'read')
    const { rows, hasEarlier } = result.value
    this.history.take(sessionId, rows)
    const seat = seatBefore(rows, window.seat)
    const { events, start, usages, authors } = earlierTurns({ ...this.contextOf(sessionId), seat }, rows, window.start, !hasEarlier)
    this.takeUsages(usages)
    this.takeAuthors(sessionId, authors)
    Object.assign(window, { start, hasEarlier, oldest: oldestOf(rows) ?? window.oldest, seat })
    return { ok: true, value: { records: events.map(recordOf), hasMore: hasEarlier } }
  }

  private async *follow(sessionId: SessionId, signal: AbortSignal | undefined): AsyncGenerator<SessionFollowFrame> {
    const ref = this.refOf(sessionId)
    const task = this.tasks.opened.getSnapshot().get(sessionId)
    const { oaConversation } = this.ctx.remote
    let transcript: RowTranscript | undefined
    const signals = new Signals<WindowSignal>()
    this.signals.set(sessionId, signals)
    this.tellMoves()
    this.deliveries.opened(sessionId)
    try {
      const frames = task === undefined ? oaConversation.follow(ref, {}, signal) : oaConversation.followTask(ref, task.taskId, {}, signal)
      for await (const told of interleaved(frames, signals)) {
        if ('signal' in told) {
          if (transcript === undefined) continue
          const { signal: what } = told
          yield* this.tell(sessionId, what === 'changed' ? transcript.changed() : transcript.moving(what === 'moving'))
          continue
        }
        const { frame } = told
        // Rows are told only once every message sent from here is known by its request.
        await this.sending.get(sessionId)?.catch(() => undefined)
        switch (frame.kind) {
          case 'baseline': {
            // A log opens once; the directory's later windows replace this one through a new opening.
            if (transcript !== undefined) throw new RemoteStreamCarrierError('The conversation started a new window')
            const { rows, hasEarlier } = frame.page
            const next = (this.windows.get(sessionId)?.cursor ?? -1) + 1
            // A rewind replaces the visible rows, but the Session journal keeps counting forward.
            const start = { ...FIRST_WINDOW, seq: rows.length === 0 ? next : Math.max(next, FIRST_WINDOW.seq) }
            const { agentId, supplierId, modelId } = this.entries.getSnapshot().get(sessionId) ?? {}
            const now: Seat | undefined = agentId && { agentId, ...supplierId && { supplierId }, ...modelId && { modelId } }
            const seat = seatBefore(rows, now)
            transcript = new RowTranscript({ ...this.contextOf(sessionId), seat }, start, !hasEarlier)
            const { events, cursor, assistantStream } = transcript.open(frame.page, next > 0)
            this.windows.set(sessionId, { cursor, start, hasEarlier, oldest: oldestOf(rows), seat })
            this.publishPending(sessionId, ref, frame.page.pending)
            this.takeState(sessionId, () => { this.states.set(sessionId, frame.page.state) })
            this.takePlan(sessionId, rows)
            this.takeUsages(transcript.usages)
            this.takeAuthors(sessionId, transcript.authors, true)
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
            if (transcript !== undefined) {
              const change = transcript.upsert(frame.row)
              this.takeUsages(transcript.usages)
              this.takeAuthors(sessionId, transcript.authors)
              yield* this.tell(sessionId, change)
            }
            break
          case 'retire':
            throw new RemoteStreamCarrierError('The conversation took rows back')
          case 'pending':
            this.publishPending(sessionId, ref, frame.requests)
            break
          case 'state':
            if (frame.state.promptIndex) {
              this.history.indexes.set(new Map(this.history.indexes.getSnapshot()).set(sessionId, frame.state.promptIndex))
              break
            }
            this.takeState(sessionId, () => { this.states.merge(sessionId, frame.state) })
            if (transcript !== undefined) {
              const change = transcript.state(frame.state)
              this.takeAuthors(sessionId, transcript.authors)
              yield* this.tell(sessionId, change)
            }
            break
        }
      }
    } finally {
      if (this.signals.get(sessionId) === signals) {
        this.signals.delete(sessionId)
        this.ctx.conversation.senders.set(sessionId, undefined)
      }
      this.takeAuthors(sessionId, new Map(), true)
      this.changes.forget(sessionId)
      this.publishPending(sessionId, ref, [])
      this.states.set(sessionId, undefined)
    }
  }

  private takeAuthors(session: SessionId, authors: ReadonlyMap<number, Seat>, isWhole = false): void {
    const all = this.authors.getSnapshot()
    const known = isWhole ? undefined : all.get(session)
    const isKnown = [...authors].every(([turn, seat]) => known?.get(turn) === seat)
    if (isKnown && (!isWhole || !all.has(session))) return
    const next = new Map(all)
    if (isWhole && authors.size === 0) next.delete(session)
    else next.set(session, new Map([...known ?? [], ...authors]))
    this.authors.set(next)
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
