/** One contiguous timeline rendered as a DSH session journal, shared with read-only CLI tasks. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type {
  SessionAssistantStreamBaseline, SessionAssistantStreamFrame, SessionFollowFrame, SessionRequestId, SessionWireEvent,
} from '@deepseek-ai/dsh-api-session-controller/types'
import type { AttachmentId, ImageMediaType } from '@deepseek-ai/dsh-attachment/types'
import type { TurnLocation } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ContentBlock, LlmAttemptId, MessageId as DshMessageId, ToolCallId } from '@deepseek-ai/dsh-llm/types'
import { SessionSeq, type SessionId, type SessionEventMap, type SessionEventType, type TurnEndReason } from '@deepseek-ai/dsh-session/types'
import { assertNever } from '@deepseek-ai/dsh-util-values'
import { proseWithoutKeys } from '@openatelier/backend-contract'
import type { AgentTimelineItem, ProviderSubagentListPayload, ToolCallTimelineItem } from '@openatelier/backend-contract'
import { NOTICE_CHANGE_EVENT, NOTICE_EVENT, type AgentNotice } from '../notice/notice.ts'
import type { TimelineRow } from '../timeline-sync/fold.ts'
import { systemFailure, type TurnLog, type TurnOutcome } from '../timeline-sync/turns.ts'
import { jsonOf } from './message.ts'
import { TODO_CALL, translateTool, type ToolContext, type TranslatedCall } from './timeline-tool-call.ts'
import type { FileChange } from './timeline-changes.ts'

declare module '@deepseek-ai/dsh-session/types' {
  interface TurnEndReasonMap {
    /** Imported provider history carries no evidence of how this turn ended. */
    unknown: { kind: 'unknown' }
  }
}

type Author = { provider: string; model: string }
type Task = ProviderSubagentListPayload['subagents'][number]
type Message = Extract<AgentTimelineItem, { type: 'user_message' }>

/** Local facts used for links, echo acknowledgement, and labels, never to rewrite provider text. */
export interface TranscriptContext extends ToolContext {
  readonly model: Author
  readonly task?: Task
  readonly origin?: { title: string; session?: SessionId }
  requestOf?(id: string): SessionRequestId | undefined
  sessionOf?(agentId: string, serverId?: string): SessionId | undefined
  changesAfter?(id: string): readonly Pick<AgentNotice, 'title' | 'divider'>[]
  changed?(this: void, seq: number, turn: number, changes: readonly FileChange[]): void
  moving?(): Pick<AgentNotice, 'title'>
}

/** What a live change adds to the window; undefined asks for the whole window again. */
export type TranscriptChange = readonly Exclude<SessionFollowFrame, { type: 'snapshot' }>[] | undefined

/** The whole window as a follow opening carries it. */
export interface TranscriptWindow {
  readonly events: readonly SessionWireEvent[]
  /** Seq of the last event; the seq before the first one while there is none. */
  readonly cursor: number
  readonly assistantStream: SessionAssistantStreamBaseline
}

/** First seq and first turn number of a window. */
export interface TranscriptStart { readonly seq: number; readonly turn: number }

/** Where a conversation's first window with rows begins, with room below it for the history loaded later. */
export const FIRST_WINDOW: TranscriptStart = { seq: 1_000_000_000, turn: 1_000_000 }

/** The sender named on an incoming message, even when its conversation is no longer available. */
type Sender = Pick<AgentNotice, 'title' | 'opens'>

const TASK_SOURCE = { kind: 'user', isTask: true } as const

/**
 * Recognize messages from agents and instructions given to a subagent.
 * @param source - the source of a user message.
 * @returns whether it is one.
 */
export function isTaskSource(source: unknown): source is typeof TASK_SOURCE & { readonly sender?: Sender } {
  if (typeof source !== 'object' || source === null || !('kind' in source) || source.kind !== 'user'
    || !('isTask' in source) || source.isTask !== true) return false
  if (!('sender' in source)) return true
  const { sender } = source
  return typeof sender === 'object' && sender !== null && 'title' in sender && typeof sender.title === 'string'
    && (!('opens' in sender) || (typeof sender.opens === 'string' && sender.opens.length > 0))
}
type SurfacePlacement = { readonly surfaceOp: 'append' }

interface ReplyAttempt {
  readonly row: string
  readonly step: number
  readonly attemptId: LlmAttemptId
  readonly startedAfterSeq: number
  readonly kind: 'text' | 'reasoning'
  text: string
  chunks: number
  /** What was told while it is written. */
  readonly notices: Map<string, AgentNotice>
}

interface OpenTurn {
  readonly anchor: number
  readonly number: number
  readonly first: number
  readonly startedAt: number
  readonly changes: FileChange[]
  readonly toolSteps: Map<string, { step: number; name: string; args: string }>
  steps: number
  unusedStep: number | undefined
  reply?: string
}

/**
 * @param rows - The newly loaded contiguous window.
 * @param after - Agent known at the end of that window.
 * @returns Who was answering before the first switch.
 */
export function seatBefore(rows: readonly TimelineRow[], after: Author): Author {
  const change = rows.find(row => row.item.type === 'provider_switch')?.item
  if (change?.type !== 'provider_switch') return after
  return { provider: change.fromProvider, model: change.fromModel ?? '' }
}

function reasonOf(outcome: TurnOutcome): TurnEndReason {
  switch (outcome.kind) {
    case 'completed': return { kind: 'completed' }
    case 'aborted': return { kind: 'aborted', reason: { kind: 'user' } }
    case 'interrupted': return { kind: 'interrupted' }
    case 'unknown': return { kind: 'unknown' }
    case 'error': {
      const { reason, original } = outcome
      const error = {
        message: '', code: '', reason: proseWithoutKeys(reason),
        ...original === undefined ? {} : { original: proseWithoutKeys(original) },
      }
      return { kind: 'error', error }
    }
    case 'running': throw /* plain-error: Running turns have no terminal event. */ new Error('The turn is still running')
  }
}

const childNotices = new Set(['agent_finished', 'agent_errored', 'agent_needs_permission', 'agent_closed'])

/** DSH event numbers advance independently of the source anchors, even when a rewind empties the window. */
export class RowTranscript {
  private frames: Exclude<SessionFollowFrame, { type: 'snapshot' }>[] = []
  private readonly drawn: TimelineRow[] = []
  private readonly toldChanges = new Map<string, string>()
  private readonly compactions: string[] = []
  private turn: OpenTurn | undefined
  private ended: { anchor: number; first: number; kind: TurnOutcome['kind'] } | undefined
  private attempt: ReplyAttempt | undefined
  private nextSeq: number
  private turns: number
  private revision = 0
  private time = 0
  private seat: Author
  private lastMessage: string | undefined
  private moves = 0
  private isMoving = false
  /** Provider-supplied values are already formatted and may contain arbitrary labels. */
  readonly usages = new Map<string, NonNullable<TimelineRow['turnMetrics']>>()
  /** Author as of each turn, not the current model in the composer. */
  readonly authors = new Map<number, Author>()
  /** Only turns whose interruption this window witnessed get an explanatory footer. */
  readonly interruptions = new Set<number>()

  /**
   * @param context - Conversation-local labels and targets.
   * @param start - First DSH event and turn numbers, with room for prepended pages by default.
   * @param isUntold - Whether this window includes the very beginning of the conversation.
   */
  constructor(private readonly context: TranscriptContext, start = FIRST_WINDOW, private isUntold = false) {
    this.nextSeq = start.seq
    this.turns = start.turn - 1
    this.seat = context.model
  }

  /** First number available for the next turn. */
  get nextTurn(): number {
    return this.turns + 1
  }

  /**
   * @param rows - Folded rows in display order.
   * @param turns - Live evidence retained across local window rebuilds.
   * @param replacing - Whether this snapshot replaces an already published journal.
   * @returns The baseline with its unfinished reply, if any.
   */
  open(rows: readonly TimelineRow[], turns: TurnLog, replacing = false): TranscriptWindow {
    this.seat = seatBefore(rows, this.context.model)
    this.apply(rows, turns)
    // A resumed journal must advance even when the rewind removed every visible entry.
    if (replacing && this.frames.length === 0) {
      this.push('oa/history-cleared', {}, { ignorable: true })
    }
    const events = this.take().flatMap(frame => frame.type === 'event' ? [frame.event] : [])
    const { attempt } = this
    const active = attempt === undefined || this.turn === undefined ? {} : {
      activeAttempt: {
        attemptId: attempt.attemptId, startedAfterSeq: SessionSeq(attempt.startedAfterSeq), turn: this.turn.number, step: attempt.step,
        nextIndex: 1, stream: [{ type: 'chunk', time: this.time, chunk: this.wholeText(attempt) }],
      },
    }
    if (attempt !== undefined) attempt.chunks = 1
    return { events, cursor: this.nextSeq - 1, assistantStream: { revision: this.revision, ...active } }
  }

  /**
   * @param rows - The revised folded window.
   * @param turns - Current run outcomes.
   * @returns Append-only events, or undefined when published rows were removed, reordered, replaced or rewritten.
   */
  update(rows: readonly TimelineRow[], turns: TurnLog): TranscriptChange {
    if (rows.length < this.drawn.length) return undefined
    const changed: TimelineRow[] = []
    for (const [index, previous] of this.drawn.entries()) {
      const row = rows[index]
      if (row === previous) continue
      if (!row || row.epoch !== previous.epoch || row.id !== previous.id || row.turn !== previous.turn) return undefined
      if (row.seqStart !== previous.seqStart) return undefined
      if (row.item.type !== previous.item.type) return undefined
      if (row.item !== previous.item && JSON.stringify(row.item) !== JSON.stringify(previous.item)) {
        const runningTool = previous.item.type === 'tool_call' && previous.item.status === 'running' && this.turn?.toolSteps.has(row.id)
        if (!runningTool && row.id !== this.attempt?.row && row.item.type !== 'plugin') return undefined
        if (row.item.type === 'tool_call' && row.item.detail.type === 'plan' && row.item.metadata?.approved === false) return undefined
        changed.push(row)
      }
    }
    const { ended } = this
    if (ended && !this.turn) {
      // The journal cannot append content or change an outcome after turn/end.
      if (rows[this.drawn.length]?.turn === ended.anchor) return undefined
      let next = ended.first
      while (rows[next]?.turn === ended.anchor) next++
      const outcome = turns.resolve(rows.slice(ended.first, next), this.context.task, next < rows.length)
      if (outcome.kind !== ended.kind) return undefined
    }
    for (const row of changed) this.draw(row)
    this.apply(rows, turns)
    return this.take()
  }

  private apply(rows: readonly TimelineRow[], turns: TurnLog): void {
    const start = this.drawn.length
    for (let index = 0; index < start; index++) {
      const row = rows[index]
      if (row) this.drawn[index] = row
    }
    for (let index = start; index < rows.length; index++) {
      const row = rows[index]
      if (!row) continue
      if (this.turn && this.turn.anchor !== row.turn) this.finish(turns, true)
      this.drawn.push(row)
      this.time = Date.parse(row.timestamp)
      if (!this.turn && this.belongsToTurn(row.item)) {
        this.tellChanges()
        this.turns++
        this.turn = {
          anchor: row.turn, number: this.turns, first: index, startedAt: this.time,
          changes: [], toolSteps: new Map(), steps: 0, unusedStep: undefined,
        }
        this.authors.set(this.turns, this.seat)
        const data = { turn: this.turns, timing: { startedAt: this.time } }
        this.append('turn/start', data)
      }
      this.draw(row)
    }
    this.finish(turns)
    if (!this.turn) this.tellChanges()
  }

  private belongsToTurn(item: AgentTimelineItem): boolean {
    return item.type !== 'plugin' && item.type !== 'provider_switch' && item.type !== 'notification' &&
      item.type !== 'error' && item.type !== 'compaction'
  }

  private finish(turns: TurnLog, followed = false): void {
    const turn = this.turn
    if (!turn) return
    const rows = this.drawn.slice(turn.first)
    const outcome = turns.resolve(rows, this.context.task, followed)
    if (outcome.kind === 'running') return
    this.settleReply()
    for (const id of this.compactions.splice(0)) {
      this.notice({ id, title: this.context.words.stopped, severity: 'info', description: '' }, true)
    }
    if (turn.unusedStep !== undefined) this.append('step/end', { turn: turn.number, step: turn.unusedStep })
    for (const { step } of turn.toolSteps.values()) this.append('step/end', { turn: turn.number, step })
    if (turn.changes.length) {
      const { seq } = this.push('workspace/changes', { turn: turn.number })
      this.context.changed?.(seq, turn.number, turn.changes)
    }
    if (outcome.kind === 'interrupted' && outcome.disconnected) this.interruptions.add(turn.number)
    const footer = turn.reply ?? rows.findLast(row => row.item.type === 'tool_call')?.id
    if (footer && outcome.metrics?.length) this.usages.set(footer, outcome.metrics)
    const model = outcome.metrics?.find(metric => metric.label === 'Model')?.value
    if (model) this.authors.set(turn.number, { ...this.seat, model })
    const timing = { startedAt: outcome.startedAt ?? turn.startedAt, endedAt: outcome.endedAt ?? this.time }
    const data: NonNullable<TurnLocation['end']>['data'] = { turn: turn.number, reason: reasonOf(outcome), timing }
    this.append('turn/end', data)
    this.ended = { anchor: turn.anchor, first: turn.first, kind: outcome.kind }
    this.turn = undefined
  }

  private draw(row: TimelineRow): void {
    this.time = Date.parse(row.timestamp)
    const { item, id } = row
    const { words } = this.context
    switch (item.type) {
      case 'user_message':
        this.message(id, item)
        return
      case 'assistant_message':
      case 'reasoning': {
        if (systemFailure(item) || !item.text || !this.turn) return
        if (this.attempt?.row !== id) {
          this.settleReply()
          const kind = item.type === 'reasoning' ? 'reasoning' : 'text'
          this.attempt = this.startReply(id, kind)
          if (kind === 'text') this.turn.reply = id
        }
        this.growReply(this.attempt, item.text)
        return
      }
      case 'tool_call':
        this.tool(id, item)
        return
      case 'todo': {
        this.settleReply()
        if (item.items.length === 0) return
        const todos = item.items.map((task) => {
          const status = task.status ?? (task.completed ? 'completed' : 'pending')
          return { ...task, content: task.text, status }
        })
        this.call(id, id, { name: TODO_CALL, args: { todos }, result: { text: '', isError: false, meta: {} } })
        return
      }
      case 'error':
      case 'notification':
        this.notice({ id, title: proseWithoutKeys(item.message), severity: item.type === 'error' ? 'error' : item.level, description: '' })
        return
      case 'compaction': {
        this.settleReply()
        if (item.status === 'loading') {
          this.compactions.push(id)
          this.notice({ id, title: words.compacting, severity: 'info', description: '', isOngoing: true })
          return
        }
        const prior = this.compactions.pop()
        this.notice({ id: prior ?? id, title: words.compacted, severity: 'info', description: '' }, prior !== undefined)
        return
      }
      case 'provider_switch': {
        if (this.isMoving) this.tellMoving(false)
        this.seat = { provider: item.toProvider, model: item.toModel ?? '' }
        const from = [item.fromProvider, item.fromModel].filter(Boolean).join(' · ')
        const to = [item.toProvider, item.toModel].filter(Boolean).join(' · ')
        const move = { from, to, itemCount: item.context.includedItems, isShortened: item.context.truncated }
        this.notice({ id, severity: 'info', title: `${words.moved} ${to}`, description: '', divider: 'move', move })
        return
      }
      case 'plugin':
        // The fold retains plugin state. No timeline plugin owns a view in this deployment.
        return
      default: return assertNever(item, 'timeline row')
    }
  }

  private message(id: string, item: Message, sender?: Sender): void {
    this.settleReply()
    const content: ContentBlock[] = []
    for (const image of item.images ?? []) {
      content.push({ type: 'image', attachment: {
        attachmentId: brandString<AttachmentId>(image.path), mediaType: image.mimeType as ImageMediaType,
        bytes: image.size, name: image.fileName, width: 0, height: 0,
      } })
    }
    if (item.text) content.push({ type: 'text', text: item.text })
    const rpcId = this.context.requestOf?.(id)
    const source = sender || this.context.task ? { ...TASK_SOURCE, sender } : { kind: 'user' as const, rpcId }
    const message = { id: brandString<DshMessageId>(id), role: 'user' as const, content, source }
    this.lastMessage = id
    const step = this.openStep()
    this.append('user/message', message, { surfaceOp: 'append' })
    if (this.turn) this.turn.unusedStep = step
    if (this.isUntold) this.tellOrigin()
  }

  private notice(notice: AgentNotice, update = false): void {
    this.attempt?.notices.set(notice.id, notice)
    this.push(update ? NOTICE_CHANGE_EVENT : NOTICE_EVENT, notice, { ignorable: true })
  }

  private tool(id: string, item: ToolCallTimelineItem): void {
    const { agentMessage, detail } = item
    if (agentMessage) {
      const { sender, event, text } = agentMessage
      const opens = this.context.sessionOf?.(sender.id, sender.serverId)
      const origin = { title: sender.title ?? sender.id, ...opens ? { opens } : {} }
      if (event === 'message') {
        this.message(id, { type: 'user_message', text }, origin)
        return
      }
      this.notice({
        ...origin, id, title: proseWithoutKeys(origin.title), description: proseWithoutKeys(text),
        severity: event === 'errored' ? 'error' : 'info',
      })
      return
    }
    if (detail.type === 'plain_text' && (childNotices.has(item.name) || item.metadata?.source === 'codex_stream_retry')) {
      const severity = item.name === 'agent_errored' ? 'error' : 'info'
      this.notice({ id, title: proseWithoutKeys(detail.text ?? detail.label ?? ''), severity, description: '' })
      return
    }
    if (detail.type === 'plan' && item.metadata?.approved === false) {
      this.notice({ id, title: this.context.words.rejected, severity: 'warning', description: '', detail: detail.text, isPlan: true })
      return
    }
    this.call(id, item.callId, translateTool(item, this.context))
  }

  private call(id: string, nativeId: string, call: TranslatedCall): void {
    const turn = this.turn
    if (!turn) return
    const callId = brandString<ToolCallId>(nativeId)
    const previous = turn.toolSteps.get(id)
    if (!previous) this.settleReply()
    const step = previous?.step ?? this.openStep()
    const args = JSON.stringify(call.args)
    if (previous?.name !== call.name || previous.args !== args) {
      turn.toolSteps.set(id, { step, name: call.name, args })
      this.append('tool/call', { turn: turn.number, step, callId, name: call.name, arguments: args })
    }
    const { result } = call
    if (!result) return
    if (call.changes) turn.changes.push(...call.changes)
    this.append('tool/result', {
      turn: turn.number, step, message: {
        id: brandString<DshMessageId>(`${id}/result`), role: 'tool', toolCallId: callId, source: { kind: 'tool', callId },
        content: result.text === '' ? [] : [{ type: 'text', text: result.text }], ...result.isError ? { isError: true } : {},
      },
      meta: jsonOf(result.meta), ...result.error === undefined ? {} : { error: result.error },
    }, { surfaceOp: 'append' })
    turn.toolSteps.delete(id)
    this.append('step/end', { turn: turn.number, step })
  }

  /**
   * Say at once what the user changed between two turns.
   * @returns the events.
   */
  changed(): TranscriptChange {
    if (this.turn === undefined) this.tellChanges()
    return this.take()
  }

  /**
   * Say that a message takes the conversation to somebody else, until that is so or came to nothing.
   * @param isUnderWay - whether it does.
   * @returns the events.
   */
  moving(isUnderWay: boolean): TranscriptChange {
    if (isUnderWay !== this.isMoving) this.tellMoving(isUnderWay)
    return this.take()
  }

  private tellMoving(isUnderWay: boolean): void {
    this.isMoving = isUnderWay
    if (isUnderWay) this.moves += 1
    const told: AgentNotice = {
      id: `moving/${String(this.moves)}`, severity: 'info', description: '', divider: 'moving',
      title: this.context.moving?.().title ?? this.context.words.moved,
      ...isUnderWay ? { isOngoing: true } : { isGone: true },
    }
    this.push(isUnderWay ? NOTICE_EVENT : NOTICE_CHANGE_EVENT, told, { ignorable: true })
  }

  private take(): Exclude<SessionFollowFrame, { type: 'snapshot' }>[] {
    const { frames } = this
    this.frames = []
    return frames
  }

  /** Say what changed since the last turn, once each. */
  private tellChanges(): void {
    const { lastMessage } = this
    if (lastMessage === undefined) return
    for (const [index, { title, divider }] of (this.context.changesAfter?.(lastMessage) ?? []).entries()) {
      const id = `${lastMessage}/change-${String(index)}`
      const said = this.toldChanges.get(id)
      if (said === title) continue
      this.toldChanges.set(id, title)
      const told: AgentNotice = {
        id, severity: 'info', title, description: '', ...divider === undefined ? {} : { divider },
      }
      this.push(said === undefined ? NOTICE_EVENT : NOTICE_CHANGE_EVENT, told, { ignorable: true })
    }
  }

  private tellOrigin(): void {
    this.isUntold = false
    const { origin } = this.context
    if (origin === undefined) return
    const { title, session } = origin
    const told: AgentNotice = { id: 'origin', severity: 'info', divider: 'origin', title, description: '', ...session === undefined ? {} : { opens: session } }
    this.push(NOTICE_EVENT, told, { ignorable: true })
  }

  private openStep(): number {
    const { turn } = this
    if (turn === undefined) throw /* plain-error: Every caller opens the turn first. */ new Error('A step needs an open turn')
    const { unusedStep } = turn
    if (unusedStep !== undefined) {
      turn.unusedStep = undefined
      return unusedStep
    }
    turn.steps += 1
    this.append('step/start', { turn: turn.number, step: turn.steps })
    return turn.steps
  }

  private startReply(row: string, kind: ReplyAttempt['kind']): ReplyAttempt {
    const step = this.openStep()
    const { turn } = this
    if (turn === undefined) throw /* plain-error: Every caller opens the turn first. */ new Error('A reply needs an open turn')
    const attempt: ReplyAttempt = {
      row, step, kind, attemptId: brandString<LlmAttemptId>(`${row}/reply`), startedAfterSeq: this.nextSeq - 1, text: '', chunks: 0,
      notices: new Map(),
    }
    this.attempt = attempt
    this.revise(revision => ({
      type: 'start', attemptId: attempt.attemptId, revision, startedAfterSeq: SessionSeq(attempt.startedAfterSeq), turn: turn.number, step,
    }))
    return attempt
  }

  private growReply(attempt: ReplyAttempt, text: string): void {
    if (text === attempt.text) return
    const isContinuation = text.startsWith(attempt.text)
    const added = text.slice(attempt.text.length)
    attempt.text = text
    const delta = attempt.kind === 'text' ? { type: 'text-delta', index: 0, text: added } : { type: 'reasoning-delta', index: 0, text: added }
    this.revise(revision => ({
      type: 'chunk', attemptId: attempt.attemptId, revision, index: attempt.chunks, time: this.time,
      chunk: isContinuation ? delta : this.wholeText(attempt),
    }))
    attempt.chunks += 1
  }

  /** The chunk that sets a reply's whole text at once. */
  private wholeText({ kind, text }: ReplyAttempt) {
    return { type: 'block-end', index: 0, block: { type: kind, text } }
  }

  /** Tell the reply being written as a finished message and close its step. */
  private settleReply(): void {
    const { attempt, turn } = this
    if (attempt === undefined || turn === undefined) return
    const { step, attemptId, kind, text } = attempt
    const position = { turn: turn.number, step }
    const { seq } = this.append('assistant/message', {
      ...position, stream: [],
      message: {
        id: brandString<DshMessageId>(attempt.row), role: 'assistant', content: [{ type: kind, text }],
        source: { kind: 'model', ...this.seat },
      },
    }, { surfaceOp: 'append' })
    this.revise(revision => ({
      type: 'end', attemptId, revision, index: attempt.chunks, outcome: { kind: 'committed', eventType: 'assistant/message', seq },
    }))
    this.append('step/end', position)
    // A reply takes its place once it is finished, which would put it below what was told while it was written.
    for (const notice of attempt.notices.values()) this.push(NOTICE_CHANGE_EVENT, { ...notice, isPlacedHere: true }, { ignorable: true })
    this.attempt = undefined
  }

  private revise(frame: (revision: number) => SessionAssistantStreamFrame): void {
    this.revision += 1
    this.frames.push({ type: 'assistant-stream', frame: frame(this.revision) })
  }

  private append<T extends SessionEventType>(type: T, data: SessionEventMap[T], placement?: SurfacePlacement): { readonly seq: number } {
    return this.push(type, data, placement)
  }

  private push(type: string, data: object, marks?: SurfacePlacement | { readonly ignorable: true }): { readonly seq: number } {
    const seq = SessionSeq(this.nextSeq)
    this.nextSeq += 1
    this.frames.push({ type: 'event', event: { type, seq, time: this.time, data: jsonOf(data), ...marks } })
    return { seq }
  }
}

/**
 * @param context - Conversation-local facts for the older turns.
 * @param rows - Preceding whole turns in chronological order.
 * @param turns - Their observed outcomes.
 * @param window - Where the existing journal starts.
 * @param isStart - Whether there are no earlier entries.
 * @returns The prepend ending immediately before the existing journal.
 */
export function earlierTurns(
  context: TranscriptContext, rows: readonly TimelineRow[], turns: TurnLog, window: TranscriptStart, isStart: boolean,
) {
  const { changed: _record, ...measuring } = context
  const measured = new RowTranscript(measuring, { seq: 0, turn: 0 }, isStart)
  const { length } = measured.open(rows, turns).events
  const start = { seq: window.seq - length, turn: window.turn - measured.nextTurn }
  const transcript = new RowTranscript(context, start, isStart)
  const { events } = transcript.open(rows, turns)
  return { events, start, usages: transcript.usages, authors: transcript.authors, interruptions: transcript.interruptions }
}
