/** An agent's conversations in the private daemon: the newest history window merged with live rows, and the open requests. */
import { isDeepStrictEqual } from 'node:util'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { InstanceId, NativeRef } from '@openatelier/agent-contracts/host'
import type {
  Command, ConversationFrame, ConversationItem, Cursor, EarlierPage, FailureCode, ItemId, MessageId, PublicUpdate, Row, SearchInput,
  SearchPage, QueuedMessage, SessionState, ToolOutput, TurnId, Usage,
} from '@openatelier/agent-contracts/public'
import type { Lease, Runtime } from '@openatelier/paseo-runtime'
import type { SessionOutboundMessage } from '@getpaseo/protocol/messages'
import type { PaseoAgent, PermissionRequest } from './agent.ts'
import type { AgentSnapshot, PaseoClient as Client, QueueState, TimelineEntry, TimelineMatches, TimelinePage } from './client.ts'
import { ProviderFailure } from './failure.ts'
import { pendingOf, toolDetail } from './interactions.ts'
import { Guard, leases, type Offer, offerFrom, outlet, scoped, valueOf, withLease } from './leases.ts'
import type { CallNote, CallNotes } from './call-notes.ts'
import type { PaseoCommands } from './commands.ts'
import { launchOf, type PaseoLaunches } from './launches.ts'
import { messageOf, queuedPrompt } from './message.ts'
import type { PaseoOptions } from './options.ts'
import { foreignAgent, requireOwnAgent, stoppedTurn, stoppedTurns } from './sessions.ts'
import { UpdateBuffer } from './update-buffer.ts'

type Item = TimelineEntry['item']
type ToolCall = Extract<Item, { type: 'tool_call' }>
type ToolDetail = ToolCall['detail']
type ToolUpdate = Extract<PublicUpdate, { toolCallId: string }>
type PlanEntry = Extract<PublicUpdate, { sessionUpdate: 'plan' }>['entries'][number]
type TimelineMessage = Extract<SessionOutboundMessage, { type: 'agent_stream' | 'agent.timeline.replacement' | 'agent.timeline.rewind' }>
/** A daemon timeline message for this agent, the end of the subscription, or a hint to read again what is beside the history. */
type Change = TimelineMessage | { readonly type: 'failed'; readonly error: unknown } | { readonly type: 'queue' } | { readonly type: 'settings' }
  | { readonly type: 'commands'; readonly commands: readonly Command[] }

/** How much of a conversation one reader holds. Set by the deployment (§5.2). */
export interface TimelineLimits {
  /** Rows of the newest whole turns sent in a baseline. */
  readonly windowRows: number
  /** Live changes a reader may fall behind by before it gets a fresh baseline instead. */
  readonly backlogLimit: number
}

/** What a conversation is put together from. */
export interface TimelineParts {
  readonly limits: TimelineLimits
  /** Reads what can be changed about a Session. */
  readonly options: PaseoOptions
  readonly commands: PaseoCommands
  /** Tells what the Session brings. */
  readonly launches: PaseoLaunches
  /** What is known of calls besides the history. */
  readonly notes: CallNotes
  /** Host warning for commands that could not be read: the conversation goes on without them. */
  readonly report: (error: unknown) => void
}

/** Shell output beyond this is cut from the front. Approval material is never cut. */
const outputTailChars = 4000
const toolKinds: Record<ToolDetail['type'], ToolUpdate['kind']> = {
  shell: 'execute', read: 'read', edit: 'edit', write: 'edit', search: 'search', fetch: 'fetch',
  worktree_setup: 'other', sub_agent: 'other', plain_text: 'other', plan: 'other', unknown: 'other',
}
const toolStatuses: Record<ToolCall['status'], ToolUpdate['status']> = {
  running: 'in_progress', completed: 'completed', failed: 'failed', canceled: 'failed',
}
const turnEnds = new Set(['turn_completed', 'turn_failed', 'turn_canceled'])

/** What a row alone does not say. */
export interface RowContext extends Pick<PaseoAgent, 'namesCommandDirectory'> {
  readonly notes: ReadonlyMap<string, CallNote>
  /** Whether a user message joined a turn already running. */
  readonly isSteered?: boolean
  /** Whether its turn was stopped. */
  readonly isStopped?: boolean
}

/** @param status How far the daemon saw a compaction get.
 * @param isStopped Whether its turn was stopped, after which no end comes.
 * @returns The status shown.
 */
function compactionStatus(status: 'loading' | 'completed', isStopped: boolean): 'in_progress' | 'completed' | 'cancelled' {
  if (status === 'completed') {
    return 'completed'
  }
  return isStopped ? 'cancelled' : 'in_progress'
}

/** What stands for an answer the user typed hidden. */
const hiddenAnswer = '••••'

/** The daemon writes the answers to an agent's questions into the call's text, the secret ones too.
 * @param call Daemon tool call.
 * @returns Its detail with those answers hidden.
 */
function withoutSecrets({ detail, metadata }: ToolCall): ToolDetail {
  if (detail.type !== 'plain_text' || !Array.isArray(metadata?.questions)) {
    return detail
  }
  const questions: readonly { readonly id?: unknown; readonly isSecret?: unknown }[] = metadata.questions
  const answers = (metadata.answers ?? {}) as Readonly<Record<string, unknown>>
  let text = detail.text ?? ''
  for (const { id, isSecret } of questions) {
    const values = typeof id === 'string' ? answers[id] : undefined
    if (isSecret === true && Array.isArray(values)) {
      text = text.replaceAll(`${String(id)}: ${values.join(', ')}`, `${String(id)}: ${hiddenAnswer}`)
    }
  }
  return { ...detail, text }
}

/** @param call Daemon tool call.
 * @param context What the daemon's detail leaves open.
 * @returns The tool row's update, with the output tail and the outcome where the daemon reports one.
 */
function toolUpdate(call: ToolCall, { notes, namesCommandDirectory }: RowContext): ToolUpdate {
  const note = notes.get(call.callId)
  const detail = withoutSecrets(call)
  const directory = detail.type === 'shell' && namesCommandDirectory ? detail.cwd : undefined
  const output = toolOutput(call.detail)
  const error = call.status === 'failed' ? errorText(call.error) : undefined
  return {
    sessionUpdate: 'tool_call',
    toolCallId: call.callId,
    name: call.name,
    kind: toolKinds[call.detail.type],
    status: toolStatuses[call.status],
    detail: toolDetail(call, detail, { directory, scope: note?.scope }),
    ...(output === undefined ? {} : { output }),
    ...(error === undefined ? {} : { error }),
    ...(call.status === 'canceled' ? { outcome: 'cancelled' } : {}),
    ...(call.status === 'failed' && note?.refused ? { outcome: 'denied' } : {}),
  }
}

/** @param text What a tool printed.
 * @returns Its end, marked when the start was cut.
 */
function tail(text: string): Pick<ToolOutput, 'text' | 'truncated'> {
  return { text: text.slice(-outputTailChars), truncated: text.length > outputTailChars }
}

/** @param detail Daemon tool detail.
 * @returns What the tool gave back, or undefined while it has given nothing.
 */
function toolOutput(detail: ToolDetail): ToolOutput | undefined {
  switch (detail.type) {
    case 'shell': {
      if (detail.output === undefined && detail.exitCode == null) {
        return undefined
      }
      return { ...tail(detail.output ?? ''), ...(detail.exitCode == null ? {} : { exitCode: detail.exitCode }), links: [] }
    }
    case 'read':
      return detail.content === undefined ? undefined : { ...tail(detail.content), links: [] }
    case 'search': {
      const links = (detail.webResults ?? []).map(({ title, url }) => ({ type: 'resource_link' as const, uri: url, name: title }))
      const text = detail.content ?? detail.filePaths?.join('\n')
      return text === undefined && links.length === 0 ? undefined : { ...tail(text ?? ''), links }
    }
    case 'fetch':
      return detail.result === undefined ? undefined : { ...tail(detail.result), links: [] }
    case 'sub_agent':
      return detail.log === undefined || detail.log === '' ? undefined : { ...tail(detail.log), links: [] }
    case 'unknown': {
      if (detail.output == null) {
        return undefined
      }
      const text = typeof detail.output === 'string' ? detail.output : JSON.stringify(detail.output, null, 2)
      return { ...tail(text), links: [] }
    }
    default:
      return undefined
  }
}

/** @param error What the daemon keeps of a failed call: a text, an error, or the tool's own result.
 * @returns Its text.
 */
function errorText(error: unknown): string {
  if (typeof error === 'string') {
    return error
  }
  const fields: { readonly message?: unknown; readonly content?: unknown } = typeof error === 'object' && error !== null ? error : {}
  const text = fields.message ?? fields.content
  return typeof text === 'string' ? text : JSON.stringify(error)
}

/** @param task Daemon to-do item.
 * @returns The plan entry. The daemon gives no priority, so every entry is medium.
 */
function planEntry(task: Extract<Item, { type: 'todo' }>['items'][number]): PlanEntry {
  const status = task.status ?? (task.completed ? 'completed' : 'pending')
  return { content: task.text, priority: 'medium', status }
}

/** A turn the model or provider ended with an error. Whether it can be retried is the row's own business. */
const TURN_FAILED_CODE: FailureCode = 'turn-failed'

/** @param item Merged daemon row.
 * @param rowId Fallback id for rows without a daemon message id.
 * @param context What the row alone does not say.
 * @returns What the user sees, or undefined for rows that are not part of the conversation shown here.
 */
export function conversationItem(item: Item, rowId: string, context: RowContext): ConversationItem | undefined {
  const text = (sessionUpdate: 'agent_message_chunk' | 'agent_thought_chunk', body: string, id: string | undefined): ConversationItem => ({
    kind: 'update', update: { sessionUpdate, content: { type: 'text', text: body }, messageId: brandString<MessageId>(id ?? rowId) },
  })
  switch (item.type) {
    case 'user_message': {
      const { typed, attachments } = messageOf(item)
      // The directory's message id is what this provider sent as the client id.
      return {
        kind: 'update',
        update: {
          sessionUpdate: 'user_message_chunk', content: { type: 'text', text: typed },
          ...(attachments.length === 0 ? {} : { attachments }),
          messageId: brandString<MessageId>(item.clientMessageId ?? item.messageId ?? rowId),
          ...(context.isSteered ? { steered: true } : {}),
        },
      }
    }
    case 'assistant_message':
      return text('agent_message_chunk', item.text, item.messageId)
    case 'reasoning':
      return text('agent_thought_chunk', item.text, undefined)
    case 'tool_call':
      return { kind: 'update', update: toolUpdate(item, context) }
    case 'todo':
      return { kind: 'update', update: { sessionUpdate: 'plan', entries: item.items.map(planEntry) } }
    case 'error':
      return { kind: 'error', code: TURN_FAILED_CODE, message: item.message }
    case 'compaction':
      return {
        kind: 'update',
        update: {
          sessionUpdate: 'compaction_update', compactionId: rowId, status: compactionStatus(item.status, context.isStopped === true),
          ...(item.trigger === undefined ? {} : { trigger: item.trigger }),
          ...(item.preTokens === undefined ? {} : { tokensBefore: item.preTokens }),
        },
      }
    case 'notification':
      return { kind: 'update', update: { sessionUpdate: 'notice', severity: item.level, title: item.message } }
    default:
      return undefined
  }
}

/** A row held for one reader, anchored at its first source event. */
interface HeldRow {
  readonly anchor: number
  seqEnd: number
  readonly turnId: string | undefined
  /** When its first event was recorded. Unknown for a row the daemon already merged. */
  readonly startedAt: number | undefined
  /** When it stopped changing. */
  endedAt: number | undefined
  /** A user message that joined a turn after the agent had started on it. */
  readonly isSteered: boolean
  item: Item
}

/** Rows that show the agent at work. */
const agentItems = new Set<Item['type']>(['assistant_message', 'reasoning', 'tool_call'])

/** Puts the end of a turn between the turn's last row and the next event, which has a whole number. */
const turnEndOffset = 0.5

/** @param existing Earlier state of a tool call.
 * @param incoming Later state of it.
 * @returns The merged call, as the daemon merges it (timeline-projection mergeToolCallItems).
 */
function mergeToolCall(existing: ToolCall, incoming: ToolCall): ToolCall {
  const isUnknown = (detail: ToolDetail) => detail.type === 'unknown'
  const detail = isUnknown(incoming.detail) && !isUnknown(existing.detail) ? existing.detail : incoming.detail
  const merged = { ...existing, ...incoming, detail }
  if (existing.metadata || incoming.metadata) {
    merged.metadata = { ...existing.metadata, ...incoming.metadata }
  }
  return merged
}

/** @param previous Row a chunk may continue.
 * @param item The chunk.
 * @param turnId The chunk's turn.
 * @returns Whether it continues the same reply (assistant-message continuesAssistantMessage).
 */
function continuesReply(previous: HeldRow, item: Item, turnId: string | undefined): boolean {
  return previous.item.type === 'assistant_message' && item.type === 'assistant_message' && previous.turnId === turnId
    && (item.messageId === undefined || item.messageId === previous.item.messageId)
}

/**
 * The rows one reader holds, folded from source events the way the daemon folds its projected pages
 * (paseo 0.22.2 server/agent/timeline-projection), so a live chunk lands in
 * the row a later page returns for it, under the same anchor.
 */
export class TimelineRows {
  private rows: HeldRow[]
  private readonly calls = new Map<string, HeldRow>()
  private readonly stopped: Set<string>
  /** What is known of calls besides their rows. */
  readonly notes: Map<string, CallNote>

  /** @param epoch Timeline the rows belong to.
   * @param entries Merged rows of the newest page.
   * @param endSeq Last source event the page covers.
   * @param runningTurn The turn whose text rows may still grow.
   * @param stopped Turns the user stopped.
   * @param notes What is known of calls besides their rows.
   */
  constructor(readonly epoch: string, entries: readonly TimelineEntry[], public endSeq: number, runningTurn?: string,
    stopped: readonly string[] = [], notes: ReadonlyMap<string, CallNote> = new Map()) {
    this.stopped = new Set(stopped)
    this.notes = new Map(notes)
    this.rows = []
    for (const { seqStart, seqEnd, turnId, timestamp, item } of entries) {
      const recordedAt = Date.parse(timestamp)
      if (this.compacted(seqEnd, item, recordedAt)) {
        continue
      }
      // The daemon keeps the time of the last event it merged into a row.
      const isMerged = seqEnd > seqStart
      const isSettled = item.type === 'tool_call' ? item.status !== 'running' : turnId === undefined || turnId !== runningTurn
      this.rows.push({
        anchor: seqStart, seqEnd, turnId, item,
        startedAt: isMerged ? undefined : recordedAt,
        endedAt: isMerged && isSettled ? recordedAt : undefined,
        isSteered: this.joins(item, turnId),
      })
    }
    for (const row of this.rows) {
      if (row.item.type === 'tool_call') {
        this.calls.set(row.item.callId, row)
      }
    }
  }

  /** @returns Rows in display order. */
  held(): readonly HeldRow[] {
    return this.rows
  }

  /** @param item A new row.
   * @param turnId Its turn.
   * @returns Whether it is a user message in a turn the agent is already at work on. Queued messages start one together.
   */
  private joins(item: Item, turnId: string | undefined): boolean {
    return item.type === 'user_message' && turnId !== undefined
      && this.rows.some(row => row.turnId === turnId && agentItems.has(row.item.type))
  }

  /** @param turnId Turn that was stopped, or undefined when the daemon does not name it: then it is the newest one.
   * @returns The turn's end, when any of the turn is held.
   */
  stop(turnId: string | undefined): Row | undefined {
    const id = turnId ?? this.rows.at(-1)?.turnId
    if (id !== undefined) {
      this.stopped.add(id)
    }
    return this.stops().find(row => row.turn === id)
  }

  /** @param turnId A turn that got another row.
   * @returns The turn's end where it stands now, when the turn was stopped.
   */
  end(turnId: string | undefined): Row | undefined {
    return this.stops().find(row => row.turn === turnId)
  }

  /** @param callId Call something became known of.
   * @param note What is known of it now.
   * @returns Its row, when it is held.
   */
  annotate(callId: string, note: CallNote): HeldRow | undefined {
    this.notes.set(callId, note)
    return this.calls.get(callId)
  }

  /** @returns The end of every stopped turn held, right after the turn's last row. */
  stops(): Row[] {
    return [...this.stopped].flatMap((turnId) => {
      const last = this.rows.findLast(row => row.turnId === turnId)
      return last ? [{
        id: brandString<ItemId>(`${this.epoch}:${turnId}:end`), turn: brandString<TurnId>(turnId), order: last.anchor + turnEndOffset,
        item: { kind: 'turn-end' as const, reason: 'cancelled' as const },
      }] : []
    })
  }

  /** The daemon records the start and the end of a compaction apart. They are one row, which the end completes.
   * @param seq The event's place.
   * @param item Its row.
   * @param time When it was recorded.
   * @returns The compaction that ended with it, or undefined when the event ends none that is held.
   */
  private compacted(seq: number, item: Item, time: number): HeldRow | undefined {
    const running = item.type === 'compaction' && item.status === 'completed'
      ? this.rows.findLast(row => row.item.type === 'compaction' && row.item.status === 'loading')
      : undefined
    if (running) {
      running.item = { ...running.item, ...item }
      running.seqEnd = Math.max(running.seqEnd, seq)
      running.endedAt = time
    }
    return running
  }

  /** @param seq The next source event.
   * @param item Its row.
   * @param turnId Its turn.
   * @param time When it was recorded.
   * @returns The row it changed or started.
   */
  fold(seq: number, item: Item, turnId: string | undefined, time: number): HeldRow {
    this.endSeq = seq
    const compacted = this.compacted(seq, item, time)
    if (compacted) {
      return compacted
    }
    const call = item.type === 'tool_call' ? this.calls.get(item.callId) : undefined
    if (item.type === 'tool_call' && call?.item.type === 'tool_call' && call.turnId === turnId) {
      call.item = mergeToolCall(call.item, item)
      call.seqEnd = Math.max(call.seqEnd, seq)
      if (item.status !== 'running') {
        call.endedAt = time
      }
      return call
    }
    const continued = this.continued(seq, item, turnId)
    if (continued && (continued.item.type === 'assistant_message' || continued.item.type === 'reasoning')
      && (item.type === 'assistant_message' || item.type === 'reasoning')) {
      continued.item = { ...continued.item, text: `${continued.item.text}${item.text}` }
      continued.seqEnd = Math.max(continued.seqEnd, seq)
      return continued
    }
    const isSteered = this.joins(item, turnId)
    const row: HeldRow = { anchor: seq, seqEnd: seq, turnId, startedAt: time, endedAt: undefined, isSteered, item }
    this.rows.push(row)
    if (item.type === 'tool_call') {
      this.calls.set(item.callId, row)
    }
    return row
  }

  /** @param retireFromSeq First anchor taken out.
   * @param seq The retirement's own event, which also ends the range.
   * @returns The rows taken out of the conversation.
   */
  retire(retireFromSeq: number, seq: number): HeldRow[] {
    this.endSeq = seq
    const isRetired = (row: HeldRow) => row.anchor >= retireFromSeq && row.anchor < seq
    const retired = this.rows.filter(isRetired)
    this.rows = this.rows.filter(row => !isRetired(row))
    for (const [callId, row] of this.calls) {
      if (isRetired(row)) {
        this.calls.delete(callId)
      }
    }
    return retired
  }

  /** A chunk continues the text row right before it. A reply chunk with a message id also continues the same reply
   * across notices and plugin rows that arrived in between, but never across a user message or a tool call. Either way
   * it must directly follow what the rows passed over cover.
   */
  private continued(seq: number, item: Item, turnId: string | undefined): HeldRow | undefined {
    const last = this.rows.at(-1)
    if (!last) {
      return undefined
    }
    const isAdjacent = last.seqEnd + 1 === seq
    const isReasoning = last.item.type === 'reasoning' && item.type === 'reasoning' && last.turnId === turnId
    if (isAdjacent && (isReasoning || continuesReply(last, item, turnId))) {
      return last
    }
    if (item.type !== 'assistant_message' || item.messageId === undefined) {
      return undefined
    }
    const index = this.rows.findLastIndex(row => row.item.type !== 'notification' && row.item.type !== 'plugin')
    const skipped = this.rows.slice(index + 1)
    const previous = this.rows[index]
    if (previous?.item.type !== 'assistant_message' || skipped.length === 0) {
      return undefined
    }
    const coveredThrough = Math.max(previous.seqEnd, ...skipped.map(row => row.seqEnd))
    const isSameReply = previous.item.messageId === item.messageId && continuesReply(previous, item, turnId)
    return isSameReply && coveredThrough + 1 === seq ? previous : undefined
  }
}

/** @param agent The agent served.
 * @param rows What the reader holds.
 * @param row One of its rows.
 * @returns The public row, or undefined when it is not shown.
 */
function publicRow({ namesCommandDirectory }: PaseoAgent, rows: TimelineRows, row: HeldRow): Row | undefined {
  const id = `${rows.epoch}:${String(row.anchor)}`
  const isStopped = rows.end(row.turnId) !== undefined
  const item = conversationItem(row.item, id, { namesCommandDirectory, notes: rows.notes, isSteered: row.isSteered, isStopped })
  return item && {
    id: brandString<ItemId>(id), turn: brandString<TurnId>(row.turnId ?? id), order: row.anchor,
    ...(row.startedAt === undefined ? {} : { startedAt: row.startedAt }),
    ...(row.endedAt === undefined ? {} : { endedAt: row.endedAt }), item,
  }
}

/** @param agent The agent served.
 * @param rows Held rows.
 * @returns Those that are shown.
 */
function publicRows(agent: PaseoAgent, rows: TimelineRows): Row[] {
  const shown = rows.held().map(row => publicRow(agent, rows, row)).filter(row => row !== undefined)
  return [...shown, ...rows.stops()].sort((a, b) => a.order - b.order)
}

/** @param id A row id made by `publicRow`.
 * @returns The timeline and event it stands for.
 */
function positionOf(id: ItemId): { epoch: string; anchor: number } {
  const separator = id.lastIndexOf(':')
  const digits = id.slice(separator + 1)
  if (separator <= 0 || !/^\d+$/u.test(digits)) {
    throw new ProviderFailure('invalid', 'The row is not one of this conversation')
  }
  return { epoch: id.slice(0, separator), anchor: Number(digits) }
}

/** @param message Any daemon message.
 * @param agentId Followed agent.
 * @returns Whether it changes that agent's timeline.
 */
function isTimelineMessage(message: SessionOutboundMessage, agentId: string): message is TimelineMessage {
  const isTimeline = message.type === 'agent_stream' || message.type === 'agent.timeline.replacement' || message.type === 'agent.timeline.rewind'
  return isTimeline && message.payload.agentId === agentId
}

/** @param agent Daemon agent.
 * @returns The turn it is in, or null between turns.
 */
function activeTurn(agent: AgentSnapshot): NonNullable<SessionState['turn']> | null {
  const turn = agent.activeTurn
  if (!turn) {
    return null
  }
  return { id: brandString<TurnId>(turn.turnId), ...(turn.startedAt === null ? {} : { startedAt: Date.parse(turn.startedAt) }) }
}

/** @param usage What the daemon reports of the context and cost.
 * @returns The Session's usage, or undefined until the agent reported its context.
 */
function usageOf(usage: AgentSnapshot['lastUsage']): Usage | undefined {
  const { contextWindowUsedTokens: used, contextWindowMaxTokens: size, totalCostUsd } = usage ?? {}
  if (used === undefined) {
    return undefined
  }
  return {
    used, ...(size === undefined ? {} : { size }),
    ...(totalCostUsd === undefined ? {} : { cost: { amount: totalCostUsd, currency: 'USD' } }),
  }
}

/** @param queue The agent's queue in the daemon.
 * @returns The user's messages in it. Reports of other agents wait there as well and are no messages of the user's.
 */
function queueOf(queue: Pick<QueueState, 'items' | 'meta'>): Required<Pick<SessionState, 'queue' | 'queueHeld'>> {
  const items = queue.items.filter(({ sender }) => sender.kind === 'user').map((item): QueuedMessage => ({
    messageId: brandString<MessageId>(item.id), prompt: queuedPrompt(item), queuedAt: Date.parse(item.enqueuedAt),
  }))
  return { queue: items, queueHeld: queue.meta.held && items.length > 0 }
}

/** What one open conversation holds between changes. */
interface OpenView {
  readonly agentId: string
  readonly rows: TimelineRows
  readonly pending: Map<string, PermissionRequest>
  readonly queue: ReturnType<Client['agentQueue']>
  /** The settings the reader has. */
  readonly settings: SessionState
  /** Whether a read of the settings is on its way. */
  readonly reading: { isDue: boolean }
  /** Asks for the settings to be read again. */
  readonly hint: () => void
}

/** Live conversations of one agent. */
export class PaseoTimeline {
  /** @param runtime Shared private daemon.
   * @param instance Installation that owns the agents.
   * @param agent The agent served.
   * @param parts What a conversation shows besides its history, and how much of it one reader holds.
   */
  constructor(
    private readonly runtime: Runtime<Client>,
    private readonly instance: InstanceId,
    private readonly agent: PaseoAgent,
    private readonly parts: TimelineParts,
  ) {}

  /** This provider keeps nothing per reader between calls, so every follow starts with a baseline; `from` only tells
   * the reader's position, and a cursor from another connection or timeline is never trusted.
   * @param native Followed agent.
   * @param _from Reader's last cursor.
   * @param signal Ends the stream.
   * @returns A baseline per connection, then row upserts, retirements and the open requests.
   */
  follow(native: NativeRef, _from: Cursor | undefined, signal: AbortSignal): AsyncIterableIterator<ConversationFrame> {
    return outlet(this.frames(native, signal))
  }

  /** @param native Read agent.
   * @param before Oldest row the reader holds.
   * @param signal Caller cancellation.
   * @returns The whole turns right before it.
   */
  async earlier(native: NativeRef, before: ItemId, signal: AbortSignal): Promise<EarlierPage> {
    const { epoch, anchor } = positionOf(before)
    const page = await this.read(native, signal, client => client.fetchAgentTimeline(native.id, {
      direction: 'before', cursor: { epoch, seq: anchor }, limit: this.parts.limits.windowRows, wholeTurns: true,
    }))
    if (page.epoch !== epoch || page.staleCursor) {
      throw new ProviderFailure('stale', 'The conversation was replaced since the row was read')
    }
    const notes = this.parts.notes.of(native.id, page.agent)
    const rows = new TimelineRows(page.epoch, page.entries, anchor - 1, undefined, stoppedTurns(page.agent), notes)
    return { rows: publicRows(this.agent, rows), hasEarlier: page.hasOlder }
  }

  /** @param native Read agent.
   * @param input Text to find, and where the search before stopped.
   * @param signal Caller cancellation.
   * @returns Messages of the whole history that contain it.
   */
  async search(native: NativeRef, input: SearchInput, signal: AbortSignal): Promise<SearchPage> {
    const { query, from } = input
    const page = await this.read(native, signal, async (client) => {
      const found = await client.searchAgentTimeline({ agentId: native.id, query, ...(from === undefined ? {} : { cursor: from }) })
      return { next: found.nextCursor, matches: await this.placed(client, native.id, found.locations) }
    })
    return { matches: page.matches, ...(page.next === null ? {} : { next: page.next }) }
  }

  /** The daemon names a message by its last source event, and a row stands at its first.
   * @param client Connected daemon.
   * @param agentId Read agent.
   * @param locations Messages found, oldest first.
   * @returns The same messages by the place of their rows. One taken out of the history since is left out.
   */
  private async placed(client: Client, agentId: string, locations: TimelineMatches['locations']): Promise<SearchPage['matches']> {
    const messages = { user: 'user_message', assistant: 'assistant_message' } as const
    const anchors = new Map<number, number>()
    let window: TimelinePage | undefined
    for (const { seq, role } of locations.toReversed()) {
      const holds = ({ seqStart, seqEnd, item }: TimelineEntry) => item.type === messages[role] && seqStart <= seq && seq <= seqEnd
      if (!window?.entries.some(holds)) {
        window ??= await client.fetchAgentTimeline(agentId, { direction: 'tail', limit: 1, wholeTurns: true })
        const { epoch }: TimelinePage = window
        window = await client.fetchAgentTimeline(agentId, {
          direction: 'before', cursor: { epoch, seq: seq + 1 }, limit: this.parts.limits.windowRows, wholeTurns: true,
        })
      }
      const row = window.entries.find(holds)
      if (row) {
        anchors.set(seq, row.seqStart)
      }
    }
    return locations.flatMap(({ seq, role }) => {
      const order = anchors.get(seq)
      if (order === undefined) {
        return []
      }
      return [{ order, role: role === 'user' ? 'user' as const : 'agent' as const }]
    })
  }

  /** One read of the history. What it answers stays true whatever happens to the connection afterwards. */
  private async read<T>(native: NativeRef, signal: AbortSignal, call: (client: Client) => Promise<T>): Promise<T> {
    const foreign = foreignAgent(native, this.agent, this.instance)
    if (foreign) {
      throw foreign
    }
    return withLease(this.runtime, signal, async guard => (await guard.run(call)).take(), ({ outcome }) => valueOf(outcome))
  }

  private async *frames(native: NativeRef, signal: AbortSignal): AsyncGenerator<Offer<ConversationFrame>> {
    requireOwnAgent(native, this.agent, this.instance)
    for await (const lease of leases(this.runtime, signal)) {
      // While the daemon is unavailable the reader keeps what it has.
      if (!lease) {
        continue
      }
      const scope = AbortSignal.any([signal, lease.lost])
      yield* scoped(this.observe(lease, native.id, scope), scope)
    }
  }

  /** Subscribes before reading the window, so nothing published while it is read is lost. */
  private async *observe(lease: Lease<Client>, agentId: string, scope: AbortSignal): AsyncGenerator<Offer<ConversationFrame>> {
    const guard = new Guard(lease, scope)
    const changes = new UpdateBuffer<Change>()
    const ended = () => scope.aborted
    const observation = guard.use(client => client.observeTimeline([agentId], { signal: scope }))
    const stop = observation.subscribe({
      // The runtime turns off client reconnection and ends the lease on any disconnect, so the first snapshot is the only one.
      snapshot: () => {},
      update: (message) => {
        if (isTimelineMessage(message, agentId)) {
          changes.push(message)
        }
      },
      error: (error) => { changes.push({ type: 'failed', error }) },
    })
    const queue = guard.use(client => client.agentQueue(agentId))
    const leaveQueue = queue.subscribe(() => { changes.push({ type: 'queue' }) })
    // Hints come in bursts, and one read answers all those before it.
    const reading = { isDue: false }
    const hint = () => {
      if (!reading.isDue) {
        reading.isDue = true
        changes.push({ type: 'settings' })
      }
    }
    const unwatch = this.parts.options.watch(agentId, hint)
    const leaveUpdates = guard.use(client => client.subscribe((message) => {
      const isOwn = message.type === 'agent_update' && message.agentId === agentId
      // What the daemon offers for the directory may arrive after the conversation was opened.
      if (isOwn || message.type === 'providers_snapshot_update') {
        hint()
      }
    }))
    // The daemon sends the updates of what it offers only to those who ask for them.
    const offers = guard.use(client => client.observeEvents(['providers_snapshot_update'], { signal: scope }))
    let hasCommands = false
    try {
      await Promise.all([observation.ready, offers.ready])
      while (!ended()) {
        const { windowRows } = this.parts.limits
        const page = (await guard.run(client => client.fetchAgentTimeline(agentId, { direction: 'tail', limit: windowRows, wholeTurns: true }))).take()
        if (!page.agent) {
          throw new ProviderFailure('not-found', 'The daemon has no such agent')
        }
        const { agent } = page
        for (const request of agent.pendingPermissions) {
          this.parts.notes.add(agentId, request)
        }
        const notes = this.parts.notes.of(agentId, agent)
        const endSeq = page.endCursor?.seq ?? -1
        const rows = new TimelineRows(page.epoch, page.entries, endSeq, agent.activeTurn?.turnId, stoppedTurns(agent), notes)
        const pending = new Map(page.agent.pendingPermissions.map(request => [request.id, request]))
        const waiting = queueOf((await guard.run(() => queue.read())).take())
        const settings = await this.settings(guard, agent)
        yield offerFrom<ConversationFrame>(guard, () => ({
          cursor: cursorOf(lease.generation, rows),
          kind: 'baseline',
          page: {
            state: { turn: activeTurn(agent), ...waiting, ...settings },
            rows: publicRows(this.agent, rows),
            pending: [...pending.values()].map(request => pendingOf(this.agent, request)),
            hasEarlier: page.hasOlder,
          },
        }))
        // A stopped agent would be started to answer. The catalog answers for it when the user asks.
        if (!hasCommands && agent.status !== 'closed') {
          hasCommands = true
          void this.parts.commands.ask(guard, { agentId }, launchOf(agent.metadata).pluginIds).then((commands) => {
            changes.push({ type: 'commands', commands })
          }, (error: unknown) => {
            if (!scope.aborted) {
              this.parts.report(error)
            }
          })
        }
        yield* this.apply(changes, { agentId, rows, pending, queue, settings, reading, hint }, guard, scope)
      }
    } catch (error) {
      if (!scope.aborted) {
        throw error
      }
    } finally {
      stop()
      leaveQueue()
      unwatch()
      leaveUpdates()
      await Promise.all([observation.release(), offers.release()])
    }
  }

  /** @param guard The reader's connection.
   * @param agent Daemon agent as just read.
   * @returns What can be changed about the Session, what it brings, and how much of its context is used.
   */
  private async settings(
    guard: Guard<Client>, agent: AgentSnapshot,
  ): Promise<Pick<SessionState, 'config' | 'usage' | 'plugins' | 'mcpServers' | 'directories'>> {
    const usage = usageOf(agent.lastUsage)
    const { options, launches } = this.parts
    return { config: await options.read(guard, agent), ...await launches.shown(agent.metadata), ...(usage ? { usage } : {}) }
  }

  /** @param agentId Followed agent.
   * @param rows What the reader holds.
   * @param request A request just made or answered.
   * @param guard The reader's connection.
   * @yields The row of its call, when something is known of it that the history leaves out.
   */
  private *annotated(
    agentId: string, rows: TimelineRows, request: PermissionRequest, guard: Guard<Client>,
  ): Generator<Offer<ConversationFrame>> {
    const callId = this.parts.notes.add(agentId, request) ?? this.agent.callIn(request) ?? ''
    const note = this.parts.notes.of(agentId, null).get(callId)
    const held = note && rows.annotate(callId, note)
    const row = held && publicRow(this.agent, rows, held)
    if (row) {
      yield offerFrom<ConversationFrame>(guard, () => ({ cursor: cursorOf(guard.lease.generation, rows), kind: 'upsert', row }))
    }
  }

  /** The history does not say that a turn was stopped, whoever stopped it, so a later reader is told by a mark.
   * @param guard The reader's connection.
   * @param agentId Followed agent.
   * @param turnId Turn that was stopped.
   */
  private async keepEnd(guard: Guard<Client>, agentId: string, turnId: string): Promise<void> {
    try {
      const marking = guard.write(client => client.setAgentMetadata(agentId, stoppedTurn(turnId)))
      await marking
    } catch (error) {
      this.parts.report(error)
    }
  }

  /** @yields Frames for each change, until the scope ends or the reader needs a fresh baseline. */
  private async *apply(
    changes: UpdateBuffer<Change>, view: OpenView, guard: Guard<Client>, scope: AbortSignal,
  ): AsyncGenerator<Offer<ConversationFrame>> {
    const { agentId, rows, pending, queue, reading, hint } = view
    let shown = JSON.stringify(view.settings)
    const state = (value: SessionState) => offerFrom<ConversationFrame>(guard, () => ({ cursor: cursor(), kind: 'state', state: value }))
    const cursor = () => cursorOf(guard.lease.generation, rows)
    const requests = (): ConversationFrame => ({ cursor: cursor(), kind: 'pending', requests: [...pending.values()].map(request => pendingOf(this.agent, request)) })
    for await (const change of changes.drain(scope)) {
      // A slow reader gets the current window instead of every change it missed.
      if (changes.size > this.parts.limits.backlogLimit) {
        changes.clear()
        return
      }
      if (change.type === 'failed') {
        throw new ProviderFailure('offline', 'The timeline subscription failed', { cause: change.error })
      }
      if (change.type === 'queue') {
        const { data } = queue.getSnapshot()
        if (data) {
          yield state(queueOf(data))
        }
        continue
      }
      if (change.type === 'commands') {
        yield state({ commands: change.commands })
        continue
      }
      if (change.type === 'settings') {
        reading.isDue = false
        const found = (await guard.run(client => client.fetchAgent(agentId))).take()
        const settings = found ? await this.settings(guard, found.agent) : {}
        // A request may outlast its turn, such as one to carry out the plan the turn ended with, and another end with it.
        const open = found?.agent.pendingPermissions ?? []
        if (found && !isDeepStrictEqual([...pending.keys()], open.map(({ id }) => id))) {
          pending.clear()
          for (const request of open) {
            pending.set(request.id, request)
            this.parts.notes.add(agentId, request)
          }
          yield offerFrom(guard, requests)
        }
        const text = JSON.stringify(settings)
        // Most hints change nothing the user sees.
        if (found && text !== shown) {
          shown = text
          yield state(settings)
        }
        continue
      }
      if (change.type === 'agent.timeline.replacement') {
        return
      }
      if (change.type === 'agent.timeline.rewind') {
        const { epoch, seq, retireFromSeq } = change.payload
        if (epoch !== rows.epoch || seq !== rows.endSeq + 1) {
          return
        }
        const ends = rows.stops()
        const retired = rows.retire(retireFromSeq, seq).map(row => brandString<ItemId>(`${rows.epoch}:${String(row.anchor)}`))
        const remaining = new Set(rows.stops().map(row => row.id))
        for (const id of [...retired, ...ends.map(row => row.id).filter(end => !remaining.has(end))]) {
          yield offerFrom<ConversationFrame>(guard, () => ({ cursor: cursor(), kind: 'retire', id }))
        }
        continue
      }
      const { event, seq, epoch } = change.payload
      if (event.type === 'timeline') {
        // Already in the window read after subscribing.
        if (epoch === rows.epoch && seq !== undefined && seq <= rows.endSeq) {
          continue
        }
        // Another timeline, or a missing event: the daemon's own page is the only safe merge.
        if (epoch !== rows.epoch || seq !== rows.endSeq + 1) {
          return
        }
        const row = publicRow(this.agent, rows, rows.fold(seq, event.item, event.turnId, Date.parse(change.payload.timestamp)))
        // What a stopped turn still wrote goes before its end, as it does in the history.
        for (const upserted of [row, rows.end(event.turnId)].filter(candidate => candidate !== undefined)) {
          yield offerFrom<ConversationFrame>(guard, () => ({ cursor: cursor(), kind: 'upsert', row: upserted }))
        }
        continue
      }
      // An approved plan changes the mode, and a turn that ended has used more of the context.
      if (event.type === 'permission_resolved' || turnEnds.has(event.type)) {
        hint()
      }
      if (event.type === 'permission_requested') {
        pending.set(event.request.id, event.request)
        yield* this.annotated(agentId, rows, event.request, guard)
        yield offerFrom(guard, requests)
        continue
      }
      const resolved = event.type === 'permission_resolved' ? pending.get(event.requestId) : undefined
      if (resolved && pending.delete(resolved.id)) {
        // The failed call came before this event. A refusal of the daemon's own, such as for a steered turn, is not the user's.
        yield* this.annotated(agentId, rows, resolved, guard)
        yield offerFrom(guard, requests)
        continue
      }
      if (event.type === 'turn_started' && event.turnId !== undefined) {
        const turn = { id: brandString<TurnId>(event.turnId), startedAt: Date.parse(change.payload.timestamp) }
        yield state({ turn })
      }
      if (turnEnds.has(event.type)) {
        const stop = event.type === 'turn_canceled' ? rows.stop(event.turnId) : undefined
        if (stop) {
          void this.keepEnd(guard, agentId, stop.turn)
          const unfinished = rows.held().filter(({ item, turnId }) => turnId === stop.turn && item.type === 'compaction')
          for (const row of unfinished.map(held => publicRow(this.agent, rows, held)).filter(shown => shown !== undefined)) {
            yield offerFrom<ConversationFrame>(guard, () => ({ cursor: cursor(), kind: 'upsert', row }))
          }
          yield offerFrom<ConversationFrame>(guard, () => ({ cursor: cursor(), kind: 'upsert', row: stop }))
        }
        yield state({ turn: null })
      }
    }
  }
}

/** @param generation Connection the reader follows.
 * @param rows What it holds.
 * @returns Its position, bound to the connection and timeline.
 */
function cursorOf(generation: number, rows: TimelineRows): Cursor {
  return brandString<Cursor>(`${String(generation)}:${rows.epoch}:${String(rows.endSeq)}`)
}
