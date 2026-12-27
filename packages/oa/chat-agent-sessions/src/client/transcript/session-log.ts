/** Open conversations as DSH's Session logs: following one, and reading what came before its window. */
import type { Context } from '@deepseek-ai/cordis'
import { RemoteStreamCarrierError } from '@deepseek-ai/dsh-api-gateway/client'
import type { SessionSourceCalls } from '@deepseek-ai/dsh-api-session-controller/client'
import type {
  SessionFollowFrame, SessionHistoryRecord, SessionPage, SessionWireEvent,
} from '@deepseek-ai/dsh-api-session-controller/types'
import type { ImageMediaType } from '@deepseek-ai/dsh-attachment/types'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { RemoteFailure, RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { ItemId, Pending, Row, Seat, SessionEntry, SessionRef, TurnUsage } from '@openatelier/agent-contracts/public'
import { toDshSessionId } from '@openatelier/chat-content-embedded/session-ids'
import type { AgentCommands } from '../directory/commands.ts'
import type { AgentDeliveries } from '../directory/deliveries.ts'
import type { AgentHistory } from '../directory/history.ts'
import { bytesOf } from '../directory/images.ts'
import type { ConversationMarks, Mark } from '../directory/marks.ts'
import type { PlannedMoves } from '../directory/moves.ts'
import { sendMoving } from '../directory/moving-message.ts'
import type { SeatNames } from '../directory/names.ts'
import type { SessionList } from '../directory/session-list.ts'
import type { AgentStates } from '../directory/states.ts'
import { closedUp, explained, type Doing, type Translate } from '../errors.ts'
import type { Prompts } from '../send/prompts.ts'
import { type AgentTasks, isTaskSession } from '../tasks/tasks.ts'
import { interleaved, Signals } from './signals.ts'
import {
  earlierTurns, FIRST_WINDOW, RowTranscript, seatBefore, type TranscriptChange, type TranscriptContext,
  type TranscriptStart,
} from './transcript.ts'
import type { AgentChanges } from './turn-changes.ts'

/** Open requests of one conversation, as the last frame of its stream listed them. */
export type PendingSink = (session: SessionId, ref: SessionRef, requests: readonly Pending[]) => void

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

/** What this window did with a conversation. `changed`: it goes on with another connection from here. */
type WindowSignal = 'moving' | 'stayed' | 'changed'

/** What the conversations are told from. */
interface LogParts {
  /** Scope with the directory's Remote namespaces mounted. */
  readonly ctx: Context
  readonly translate: Translate
  readonly refOf: (session: SessionId) => SessionRef
  readonly names: SeatNames
  readonly list: SessionList
  readonly prompts: Prompts
  readonly deliveries: AgentDeliveries
  readonly states: AgentStates
  readonly moves: PlannedMoves
  readonly history: AgentHistory
  readonly marks: ConversationMarks
  readonly changes: AgentChanges
  readonly tasks: AgentTasks
  readonly commands: AgentCommands
  /** Receives the open requests of each followed conversation. */
  readonly publishPending: PendingSink
}

/** Tells the open conversations to DSH. */
export class SessionLog {
  /** What turns used, by the reply that closed each. */
  readonly usages = createSnapshotStore<ReadonlyMap<string, TurnUsage>>(new Map())
  /** Who answered each turn of the open conversations, by its number. */
  readonly authors = createSnapshotStore<ReadonlyMap<SessionId, ReadonlyMap<number, Seat>>>(new Map())

  /** Tells the open transcript of a conversation what this window does with it. */
  private readonly signals = new Map<SessionId, Signals<WindowSignal>>()

  /** The open window of each conversation: its end, and its oldest row, before which earlier turns are loaded. */
  private readonly windows = new Map<SessionId, ConversationWindow>()

  /** @param parts - what the conversations are told from. */
  constructor(private readonly parts: LogParts) {}

  /** An image is named by its address; the directory hands out only those the conversation showed. */
  readonly attachment: SessionSourceCalls['attachment'] = async ({ sessionId, attachment }) => {
    const result = await this.parts.ctx.remote.oaConversation.image(this.parts.refOf(sessionId), attachment.attachmentId)
    if (!result.ok) return this.refused(result.error, 'read')
    const { data, mimeType } = result.value
    return { ok: true, value: { data, attachment: { ...attachment, mediaType: mimeType as ImageMediaType, bytes: bytesOf(data) } } }
  }

  /** Have the open transcript of a conversation say that it is on another connection from here. */
  changed(session: SessionId): void {
    this.signals.get(session)?.push('changed')
  }

  /** Have the open conversations show which of them are on their way to somebody else, and their composers send what takes them there. */
  tellMoves(): void {
    const { conversation } = this.parts.ctx
    const moves = this.parts.moves.current.getSnapshot()
    for (const [session, signals] of this.signals) {
      const isRunning = this.parts.states.current.getSnapshot().get(session)?.turn != null
      signals.push(moves.get(session)?.phase === 'leaving' && !isRunning ? 'moving' : 'stayed')
      const binding = this.parts.ctx.sessions.binding(session)
      const isMoving = binding !== undefined && moves.get(session)?.phase === 'chosen'
      conversation.senders.set(session, isMoving ? message => sendMoving(binding, message, conversation) : undefined)
    }
  }

  /** The queue and what runs are part of the rows and the commands are asked for, so a change of these is passed on. */
  private takeState(sessionId: SessionId, take: () => void): void {
    const now = () => this.parts.states.current.getSnapshot().get(sessionId)
    const before = now()
    take()
    const isRowChanged = now()?.queue !== before?.queue || now()?.tasks !== before?.tasks || isTaskSession(sessionId)
    if (isRowChanged) this.parts.list.publish()
    if (now()?.commands !== before?.commands) this.parts.commands.changed(sessionId)
  }

  private refused(error: RemoteFailure, doing: Doing): RemoteResult<never> {
    return { ok: false, error: explained(error, doing, this.parts.translate) }
  }

  private contextOf(sessionId: SessionId): TranscriptContext {
    const { names, translate } = this.parts
    const entry = this.parts.list.entries.getSnapshot().get(sessionId)
    // The next message starts these agents anew, which ends more than the user would expect of it.
    const thenSend = (key: 'turn.accountRefused' | 'turn.keyRefused' | 'turn.usageLimit') =>
      translate('turn.thenSend', { said: translate(key) })
    return {
      model: { provider: entry?.supplierId ?? entry?.agentId ?? '', model: entry?.modelId ?? '' },
      filesOf: message => this.parts.prompts.sentFiles.get(message),
      requestOf: message => this.parts.prompts.requests.get(message),
      now: () => Date.now(),
      changed: (seq, turn, changes) => { this.parts.changes.record(sessionId, seq, { turn, cwd: entry?.cwd ?? '', changes }) },
      origin: this.originOf(entry),
      moved: ({ from, to, itemCount, isShortened }) => {
        const icon = to && names.iconOf(to.agentId)
        const move = { ...icon === undefined ? {} : { icon }, from: names.seatName(from), to: names.seatName(to), itemCount, isShortened }
        return { title: names.moveTitle(from, to), move }
      },
      iconOf: agent => names.iconOf(agent),
      moving: () => ({ title: closedUp(translate('move.leaving', { name: names.takerName(sessionId) })) }),
      changesAfter: message => this.parts.marks.after(sessionId, message).map(mark => this.saidOf(mark)),
      isTask: isTaskSession(sessionId),
      childUpdate: (event, called, child) => {
        const opens = child && toDshSessionId(child.id)
        const title = (opens && this.parts.list.entries.getSnapshot().get(opens)?.title) || called || translate('origin.untitled')
        return { title: translate(`child.${event}`, { title }), ...opens === undefined ? {} : { opens } }
      },
      taskStartedAt: this.parts.tasks.opened.getSnapshot().get(sessionId)?.startedAt,
      words: {
        truncated: translate('tool.truncated'), denied: translate('tool.denied'), stopped: translate('tool.stopped'),
      },
      failures: {
        'not-installed': translate('error.notInstalled'),
        'login-required': thenSend('turn.accountRefused'), 'key-refused': thenSend('turn.keyRefused'),
        'rate-limited': translate('turn.rateLimited'), 'usage-limit': thenSend('turn.usageLimit'), 'service-error': translate('turn.serviceError'),
        'context-full': translate('turn.contextFull'), timeout: translate('turn.timeout'), disconnected: translate('turn.disconnected'),
        // The row says already that the turn failed, and nothing more is known but the original words.
        'turn-failed': '',
      },
      unexplained: { afterWords: translate('turn.reasonAbove'), alone: translate('turn.noReason') },
      rejectedPlan: translate('planCall.rejected'),
      retried: translate('turn.retried'),
      compaction: {
        running: translate('compaction.running'), done: translate('compaction.done'),
        stopped: translate('compaction.stopped'), failed: translate('compaction.failed'),
        sizes: (before, after) => before === undefined || after === undefined ? '' : translate('compaction.sizes', {
          before: TOKENS.format(before), after: TOKENS.format(after),
        }),
      },
    }
  }

  private saidOf(mark: Mark): ReturnType<TranscriptContext['changesAfter']>[number] {
    if (mark.kind === 'model') return { divider: 'model', title: this.parts.translate('change.model', { model: mark.model }) }
    const title = this.parts.translate(mark.withFiles ? 'change.rewindFiles' : 'change.rewind', { turns: String(mark.turns) })
    return { divider: 'rewind', title }
  }

  /** The line below the first message of a conversation that goes on from another one. */
  private originOf(entry: SessionEntry | undefined): TranscriptContext['origin'] {
    if (entry?.origin === undefined) return undefined
    const session = toDshSessionId(entry.origin.ref.id)
    const title = this.parts.list.listed.get(session)?.title
    if (title === undefined) return { title: this.parts.translate('origin.gone') }
    return { title: this.parts.translate('origin.line', { title: title === '' ? this.parts.translate('origin.untitled') : title }), session }
  }

  /** Read the turns before the window. */
  async earlier(sessionId: SessionId, signal: AbortSignal | undefined): Promise<RemoteResult<SessionPage>> {
    const window = this.windows.get(sessionId)
    if (window?.oldest === undefined || !window.hasEarlier) return { ok: true, value: { records: [], hasMore: false } }
    const result = await this.parts.ctx.remote.oaConversation.earlier(this.parts.refOf(sessionId), window.oldest, signal)
    if (!result.ok) return this.refused(result.error, 'read')
    const { rows, hasEarlier } = result.value
    this.parts.history.take(sessionId, rows)
    const seat = seatBefore(rows, window.seat)
    const { events, start, usages, authors } = earlierTurns({ ...this.contextOf(sessionId), seat }, rows, window.start, !hasEarlier)
    this.takeUsages(usages)
    this.takeAuthors(sessionId, authors)
    Object.assign(window, { start, hasEarlier, oldest: oldestOf(rows) ?? window.oldest, seat })
    return { ok: true, value: { records: events.map(recordOf), hasMore: hasEarlier } }
  }

  /** Tell a conversation from its latest window on. */
  async *follow(sessionId: SessionId, signal: AbortSignal | undefined): AsyncGenerator<SessionFollowFrame> {
    const ref = this.parts.refOf(sessionId)
    const task = this.parts.tasks.opened.getSnapshot().get(sessionId)
    const { oaConversation } = this.parts.ctx.remote
    let transcript: RowTranscript | undefined
    const signals = new Signals<WindowSignal>()
    this.signals.set(sessionId, signals)
    this.tellMoves()
    this.parts.deliveries.opened(sessionId)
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
        await this.parts.prompts.sending.get(sessionId)?.catch(() => undefined)
        switch (frame.kind) {
          case 'baseline': {
            // A log opens once; the directory's later windows replace this one through a new opening.
            if (transcript !== undefined) throw new RemoteStreamCarrierError('The conversation started a new window')
            const { rows, hasEarlier } = frame.page
            const next = (this.windows.get(sessionId)?.cursor ?? -1) + 1
            // A rewind replaces the visible rows, but the Session journal keeps counting forward.
            const start = { ...FIRST_WINDOW, seq: rows.length === 0 ? next : Math.max(next, FIRST_WINDOW.seq) }
            const { agentId, supplierId, modelId } = this.parts.list.entries.getSnapshot().get(sessionId) ?? {}
            const now: Seat | undefined = agentId && { agentId, ...supplierId && { supplierId }, ...modelId && { modelId } }
            const seat = seatBefore(rows, now)
            transcript = new RowTranscript({ ...this.contextOf(sessionId), seat }, start, !hasEarlier)
            const { events, cursor, assistantStream } = transcript.open(frame.page, next > 0)
            this.windows.set(sessionId, { cursor, start, hasEarlier, oldest: oldestOf(rows), seat })
            this.parts.publishPending(sessionId, ref, frame.page.pending)
            this.takeState(sessionId, () => { this.parts.states.set(sessionId, frame.page.state) })
            this.parts.list.takePlan(sessionId, rows)
            this.takeUsages(transcript.usages)
            this.takeAuthors(sessionId, transcript.authors, true)
            this.parts.history.take(sessionId, rows, true)
            yield {
              type: 'snapshot', cursor, assistantStream, hasMore: hasEarlier,
              header: { version: 0, id: sessionId, createdAt: 0, isSeeded: false },
              records: events.map(recordOf),
              projections: { asOfSeq: cursor, values: {} },
            }
            break
          }
          case 'upsert':
            this.parts.list.takePlan(sessionId, [frame.row])
            this.parts.history.take(sessionId, [frame.row])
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
            this.parts.publishPending(sessionId, ref, frame.requests)
            break
          case 'state':
            if (frame.state.promptIndex) {
              this.parts.history.indexes.set(new Map(this.parts.history.indexes.getSnapshot()).set(sessionId, frame.state.promptIndex))
              break
            }
            this.takeState(sessionId, () => { this.parts.states.merge(sessionId, frame.state) })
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
        this.parts.ctx.conversation.senders.set(sessionId, undefined)
      }
      this.takeAuthors(sessionId, new Map(), true)
      this.parts.changes.forget(sessionId)
      this.parts.publishPending(sessionId, ref, [])
      this.parts.states.set(sessionId, undefined)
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
