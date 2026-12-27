/** The rows of a conversation: what one row of the daemon's history shows, and the folding of live events into rows. */
import type { AgentMetric } from '@getpaseo/protocol/agent-types'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {
  AgentNotice, ConversationItem, Cursor, ItemId, MessageId, PublicUpdate, Row, TaskId, ToolOutput, TurnFailureCode, TurnId, TurnUsage,
} from '@openatelier/agent-contracts/public'
import { proseWithoutKeys } from '@openatelier/agent-directory/parsing'
import type { PaseoAgent } from './agent.ts'
import type { CallNote } from './call-notes.ts'
import { referencesIn } from './forge.ts'
import type { AgentSnapshot, TimelineEntry } from './client.ts'
import { isPauseSentHere } from './goals.ts'
import { toolDetail } from './interactions.ts'
import { messageOf } from './message.ts'
import type { Moves } from './standing.ts'

type Item = TimelineEntry['item']
type ToolCall = Extract<Item, { type: 'tool_call' }>
type ToolDetail = ToolCall['detail']
type ToolUpdate = Extract<PublicUpdate, { toolCallId: string }>
type PlanEntry = Extract<PublicUpdate, { sessionUpdate: 'plan' }>['entries'][number]

const toolKinds: Record<ToolDetail['type'], ToolUpdate['kind']> = {
  shell: 'execute', read: 'read', edit: 'edit', write: 'edit', search: 'search', fetch: 'fetch',
  worktree_setup: 'other', sub_agent: 'other', plain_text: 'other', plan: 'other', unknown: 'other',
}
const toolStatuses: Record<ToolCall['status'], ToolUpdate['status']> = {
  running: 'in_progress', completed: 'completed', failed: 'failed', canceled: 'failed',
}

/** What a row alone does not say. */
export interface RowContext extends Pick<PaseoAgent, 'askedIn' | 'namesCommandDirectory' | 'turnFailureCode'> {
  /** Server whose native ids the directory resolves. */
  readonly serverId?: string | undefined
  /** Whether the Session runs on the agent's own account. */
  readonly isOwnAccount: boolean
  /** Whether the daemon recorded no turn for the row. */
  readonly isTurnless?: boolean
  readonly notes: ReadonlyMap<string, CallNote>
  /** Between which agents the conversation went as it left one, by the agent's own id of its Session there. */
  readonly moves?: Moves
  /** Compact references the daemon does not repeat in its history. */
  readonly metadata?: AgentSnapshot['metadata']
  /** The task each call started. */
  readonly tasks?: ReadonlyMap<string, TaskId>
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

/** @param call Daemon tool call.
 * @param context What the daemon's detail leaves open.
 * @returns The tool row's update, with the whole output and the outcome where the daemon reports one.
 */
function toolUpdate(call: ToolCall, { askedIn, notes, tasks, namesCommandDirectory }: RowContext): ToolUpdate {
  const note = notes.get(call.callId)
  const taskId = tasks?.get(call.callId)
  const { detail } = call
  const questions = askedIn(call)
  const directory = detail.type === 'shell' && namesCommandDirectory ? detail.cwd : undefined
  // The answers are told with the questions, and what the agent got back may hold the ones typed hidden.
  const output = questions ? undefined : toolOutput(detail, call.status === 'failed', call.error)
  const error = call.status === 'failed' ? errorText(call.error) : undefined
  const openedAgent = openedAgentIn(call)
  return {
    sessionUpdate: 'tool_call',
    toolCallId: call.callId,
    name: call.name,
    kind: toolKinds[detail.type],
    status: toolStatuses[call.status],
    detail: questions ? { kind: 'question', questions } : toolDetail(call, detail, { directory, scope: note?.scope }),
    ...(output === undefined ? {} : { output }),
    ...(error === undefined ? {} : { error }),
    ...(taskId === undefined ? {} : { taskId }),
    ...(openedAgent === undefined ? {} : { openedAgent }),
    ...(call.status === 'canceled' ? { outcome: 'cancelled' } : {}),
    ...((call.status === 'failed' && note?.refused)
      || (detail.type === 'plan' && call.status === 'completed' && call.metadata?.approved === false) ? { outcome: 'denied' } : {}),
  }
}

/** The tool by which an agent opens another one, as Claude Code and Codex spell it. */
const openingTool = /^(?:mcp__paseo__|paseo\.)create_agent$/u

/** @param call Daemon tool call.
 * @returns The daemon's id of the agent it opened, which its answer says somewhere in a text within a text.
 */
function openedAgentIn({ name, status, detail }: ToolCall): string | undefined {
  if (status !== 'completed' || !openingTool.test(name)) {
    return undefined
  }
  return /"agentId\\*":\s*\\*"([\w-]+)/u.exec(JSON.stringify(detail))?.[1]
}

/** @param text All a tool gave back.
 * @returns It as output, with nothing left out.
 */
function whole(text: string): ToolOutput {
  return { text, truncated: false, links: [] }
}

/** @param detail Daemon tool detail.
 * @returns What the tool gave back, or undefined while it has given nothing.
 */
function toolOutput(detail: ToolDetail, failed: boolean, error: unknown): ToolOutput | undefined {
  switch (detail.type) {
    case 'shell': {
      const raw = detail.output ?? (failed ? errorText(error) : '')
      const marker = failed ? /^Exit code (\d+)\r?(?:\n|$)/u.exec(raw) : null
      const exitCode = detail.exitCode ?? (marker ? Number(marker[1]) : undefined)
      // The code is told apart from the output, so the line that only repeats it goes.
      const isRepeated = marker !== null && Number(marker[1]) === exitCode
      if (detail.output === undefined && exitCode == null) {
        return undefined
      }
      return { ...whole(isRepeated ? raw.slice(marker[0].length) : raw), ...(exitCode == null ? {} : { exitCode }) }
    }
    case 'read':
      return detail.content === undefined ? undefined : whole(detail.content)
    case 'search': {
      const links = (detail.webResults ?? []).map(({ title, url }) => ({ type: 'resource_link' as const, uri: url, name: title }))
      const text = detail.content ?? detail.filePaths?.join('\n')
      return text === undefined && links.length === 0 ? undefined : { text: text ?? '', truncated: detail.truncated === true, links }
    }
    case 'fetch':
      return detail.result === undefined ? undefined : whole(detail.result)
    case 'sub_agent':
      return detail.log === undefined || detail.log === '' ? undefined : whole(detail.log)
    case 'unknown': {
      if (detail.output == null) {
        return undefined
      }
      return whole(typeof detail.output === 'string' ? detail.output : JSON.stringify(detail.output, null, 2))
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

/** Starts the message the daemon writes for a turn that failed (paseo 0.22.4 agent-manager appendSystemErrorTimelineMessage). */
export const systemErrorPrefix = '[System Error] '

/** The daemon tells a failed turn, such as one whose endpoint refused the key, as an assistant message, which would read as
 * the agent's reply. An agent's own reply has a message id, also one that starts with the same words, and this has none.
 * Nor does the daemon record a turn for it, and it writes none into a subagent's conversation, whose rows all have one.
 * The answer to a command has none of them either, so the daemon joins the two in one row when they follow each other.
 * @param item Daemon row.
 * @param isTurnless Whether the daemon recorded no turn for it.
 * @returns Why the turn failed, or undefined for any other row.
 */
function turnFailureIn(item: Item, isTurnless: boolean): string | undefined {
  if (!isTurnless || item.type !== 'assistant_message' || item.messageId !== undefined) {
    return undefined
  }
  const { text } = item
  if (text.startsWith(systemErrorPrefix)) {
    return text.slice(systemErrorPrefix.length)
  }
  const joinedAt = text.indexOf(`\n\n${systemErrorPrefix}`)
  return joinedAt < 0 ? undefined : text.slice(joinedAt + 2 + systemErrorPrefix.length)
}

/** The daemon puts the agent's code after the agent's words (paseo 0.22.4 agent-manager formatTurnFailedMessage). */
const failureCodeIn = /\n\ncode: (\S+)(?=\n\n|$)/u

/** The daemon counts the events of a conversation from here. */
const firstSeq = 1

/** @param row Held row.
 * @returns Whether it says why a turn failed.
 */
function isFailure({ item, isTurnless }: HeldRow): boolean {
  return turnFailureIn(item, isTurnless) !== undefined
}

/** @param message Why a turn failed.
 * @param context What the row alone does not say.
 * @returns The failure as shown.
 */
function failedTurn(message: string, { turnFailureCode, isOwnAccount }: RowContext): ConversationItem {
  const code = failureCodeIn.exec(message)?.[1]
  // An endpoint may repeat a part of the key it refused.
  return { kind: 'error', code: turnFailureCode({ code, words: message, isOwnAccount }), message: proseWithoutKeys(message) }
}

/** @param entries The newest rows of an agent's history, the oldest first.
 * @param agent Reads the agent's codes.
 * @param isOwnAccount Whether the Session runs on the agent's own account.
 * @returns What the newest turn failed from, or undefined when nothing tells that it failed.
 */
export function newestFailure(
  entries: readonly TimelineEntry[], agent: Pick<PaseoAgent, 'turnFailureCode'>, isOwnAccount: boolean,
): TurnFailureCode | undefined {
  const newestPrompt = entries.findLastIndex(({ item }) => item.type === 'user_message')
  for (const { item, turnId } of entries.slice(newestPrompt + 1).toReversed()) {
    const words = turnFailureIn(item, turnId === undefined)
    if (words !== undefined) {
      return agent.turnFailureCode({ code: failureCodeIn.exec(words)?.[1], words, isOwnAccount })
    }
  }
  return undefined
}

/** Paseo 0.22.4 tells each time Codex connects again as a call of a tool (codex-app-server-agent
 * mapCodexStreamRetryToStatusLine). No tool ran.
 */
const retrySource = 'codex_stream_retry'

/** @param call Daemon tool call.
 * @returns The retry it stands for, or undefined for a call of a tool.
 */
function retryIn({ detail, metadata }: ToolCall): Extract<PublicUpdate, { sessionUpdate: 'model_retry' }> | undefined {
  if (metadata?.source !== retrySource || detail.type !== 'plain_text') {
    return undefined
  }
  return { sessionUpdate: 'model_retry', reason: proseWithoutKeys(detail.text ?? detail.label ?? '') }
}

/** Paseo 0.22.4 tells what another agent wrote, and of an agent this one follows, as calls of tools (agent-messages/envelope
 * projectAgentMessage). No tool ran: each began a turn or joined one like a message of the user's.
 */
const noticePrefix = 'paseo-agent-message:'
const noticeEvents: Readonly<Record<string, AgentNotice['event']>> = {
  agent_finished: 'finished', agent_errored: 'errored', agent_needs_permission: 'needs-user', agent_closed: 'closed',
}

/** @param call Daemon tool call.
 * @param serverId Server whose native ids the directory resolves.
 * @returns What another agent had this one told, or undefined for a call of a tool.
 */
function noticeIn({ callId, name, detail, agentMessage }: ToolCall, serverId: string | undefined): AgentNotice | undefined {
  const author = agentMessage?.sender
  const local = author?.serverId === undefined || author.serverId === serverId
  if (agentMessage?.event === 'message') {
    const { sender, text } = agentMessage
    const id = callId.startsWith(noticePrefix) ? callId.slice(noticePrefix.length) : callId
    return {
      sessionUpdate: 'agent_notice', event: 'message', ...(local ? { sender: sender.id } : {}),
      title: sender.title?.trim() || sender.id, text, messageId: brandString<MessageId>(id),
    }
  }
  const known = noticeEvents[name]
  if (!callId.startsWith(noticePrefix) || known === undefined || detail.type !== 'plain_text') {
    return undefined
  }
  const text = detail.text ?? ''
  // Only the words tell one that was stopped from one that failed.
  const isStopped = known === 'errored' && /^Agent \S+ \(.*\) was canceled\.$/mu.test(text)
  const event = isStopped ? 'stopped' : known
  // Plain notifications carry the native id only in their opening words.
  const sender = author?.id ?? /^Agent (\S+) \(/u.exec(text)?.[1]
  return {
    sessionUpdate: 'agent_notice', event, ...(local && sender !== undefined ? { sender } : {}), title: author?.title ?? detail.label ?? '',
    text: proseWithoutKeys(text), messageId: brandString<MessageId>(callId.slice(noticePrefix.length)),
  }
}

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
      const messageId = item.clientMessageId ?? item.messageId ?? rowId
      attachments.push(...referencesIn(context.metadata, messageId))
      return {
        kind: 'update',
        update: {
          sessionUpdate: 'user_message_chunk', content: { type: 'text', text: typed },
          ...(attachments.length === 0 ? {} : { attachments }),
          messageId: brandString<MessageId>(messageId),
          ...(context.isSteered ? { steered: true } : {}),
        },
      }
    }
    case 'assistant_message': {
      const failure = turnFailureIn(item, context.isTurnless === true)
      return failure === undefined ? text('agent_message_chunk', item.text, item.messageId) : failedTurn(failure, context)
    }
    case 'reasoning':
      return text('agent_thought_chunk', item.text, undefined)
    case 'tool_call':
      return { kind: 'update', update: retryIn(item) ?? noticeIn(item, context.serverId) ?? toolUpdate(item, context) }
    case 'todo':
      return { kind: 'update', update: { sessionUpdate: 'plan', entries: item.items.map(planEntry) } }
    case 'error':
      return failedTurn(item.message, context)
    case 'compaction':
      return {
        kind: 'update',
        update: {
          sessionUpdate: 'compaction_update', compactionId: rowId, status: compactionStatus(item.status, context.isStopped === true),
          ...(item.trigger === undefined ? {} : { trigger: item.trigger }),
          ...(item.preTokens === undefined ? {} : { tokensBefore: item.preTokens }),
        },
      }
    case 'provider_switch': {
      const move = context.moves?.get(item.fromSessionId ?? '')
      const { includedItems: itemCount, truncated: isShortened } = item.context
      const to = move && { ...move.to, ...(item.toModel ? { modelId: item.toModel } : {}) }
      return { kind: 'update', update: { sessionUpdate: 'agent_change', ...move, ...(to ? { to } : {}), itemCount, isShortened } }
    }
    case 'notification':
      return { kind: 'update', update: { sessionUpdate: 'notice', severity: item.level, title: item.message } }
    default:
      return undefined
  }
}

/** A row held for one reader, anchored at its first source event. */
export interface HeldRow {
  readonly anchor: number
  seqEnd: number
  readonly turnId: string
  /** Whether the daemon recorded no turn for it. */
  readonly isTurnless: boolean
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
export const turnEndOffset = 0.5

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
 * @param isTurnless Whether the daemon recorded none for it. Such a row stands beside the turn it was put in.
 * @returns Whether it continues the same reply (assistant-message continuesAssistantMessage).
 */
function continuesReply(previous: HeldRow, item: Item, turnId: string, isTurnless: boolean): boolean {
  return previous.item.type === 'assistant_message' && item.type === 'assistant_message'
    && previous.turnId === turnId && previous.isTurnless === isTurnless
    && (item.messageId === undefined || item.messageId === previous.item.messageId)
}

/** @param row A row of text.
 * @param item More of it.
 * @param seq The last event that covers.
 * @returns Whether both are text, and the row has it now.
 */
function lengthen(row: HeldRow, item: Item, seq: number): boolean {
  const held = row.item
  const isHeldText = held.type === 'assistant_message' || held.type === 'reasoning'
  if (!isHeldText || (item.type !== 'assistant_message' && item.type !== 'reasoning')) {
    return false
  }
  row.item = { ...held, text: `${held.text}${item.text}` }
  row.seqEnd = Math.max(row.seqEnd, seq)
  return true
}

/** How the daemon writes the input and output of a turn (paseo 0.22.4 providers/metrics formatTokenPair). */
const tokenPair = /^(\S+) ↑ · (\S+) ↓$/u

const valueIn = (metrics: readonly AgentMetric[], name: string) => metrics.find(({ label }) => label === name)?.value

/** @param metrics What the daemon tells of a turn.
 * @returns The model it ran on, when it tells.
 */
function modelIn(metrics: readonly AgentMetric[]): string | undefined {
  return valueIn(metrics, 'Model')
}

/** @param metrics What the daemon tells of a turn.
 * @returns What the turn used, or undefined when it does not tell its tokens, as for Codex.
 */
function usageIn(metrics: readonly AgentMetric[]): TurnUsage | undefined {
  const [, input, output] = tokenPair.exec(valueIn(metrics, 'Tokens') ?? '') ?? []
  if (input === undefined || output === undefined) {
    return undefined
  }
  const [model, cacheHit] = [modelIn(metrics), valueIn(metrics, 'Cache')]
  return { input, output, ...(model === undefined ? {} : { model }), ...(cacheHit === undefined ? {} : { cacheHit }) }
}

/** Only observed turn boundaries, in epoch milliseconds. */
export interface TurnTimes {
  readonly startedAt?: number
  readonly endedAt: number
}

/**
 * The rows one reader holds, folded from source events the way the daemon folds its projected pages
 * (paseo 0.22.4 server/agent/timeline-projection), so a live chunk lands in
 * the row a later page returns for it, under the same anchor.
 */
export class TimelineRows {
  private rows: HeldRow[]
  private readonly calls = new Map<string, HeldRow>()
  private readonly stopped: Set<string>
  /** Actual turn boundaries, independent of the rows the daemon merged. */
  readonly times: Map<string, TurnTimes>
  /** Turns that ran to their end. */
  private readonly completed = new Set<string>()
  /** What turns used, by turn. */
  private readonly usages = new Map<string, TurnUsage>()
  /** The model each turn that completed ran on. */
  private readonly models = new Map<string, string>()
  /** What is known of calls besides their rows. */
  readonly notes: Map<string, CallNote>
  /** The task each call started. */
  private tasks: ReadonlyMap<string, TaskId> = new Map()
  /** Whether the answer to a pause sent here is still to come. */
  private isPausing = false
  /** The events of such commands and their answers. */
  private readonly passed = new Set<number>()
  /** Between which agents the conversation went. */
  moves: Moves = new Map()
  /** Metadata of the agent that supplied the page. */
  metadata: AgentSnapshot['metadata']
  /** Server that supplied this page. */
  serverId?: string
  /** Whether the Session runs on the agent's own account now. The history does not tell on which connection a turn ran. */
  isOwnAccount = true

  /** @param epoch Timeline the rows belong to.
   * @param entries Merged rows of the newest page.
   * @param endSeq Last source event the page covers.
   * @param runningTurn The turn whose text rows may still grow.
   * @param stopped Turns the user stopped.
   * @param times Recorded boundaries for earlier turns.
   * @param notes What is known of calls besides their rows.
   */
  constructor(readonly epoch: string, entries: readonly TimelineEntry[], public endSeq: number, runningTurn?: string,
    stopped: readonly string[] = [], notes: ReadonlyMap<string, CallNote> = new Map(), times: Map<string, TurnTimes> = new Map()) {
    this.times = times
    this.stopped = new Set(stopped)
    this.notes = new Map(notes)
    this.rows = []
    let isAfterPause = false
    for (const { seqStart, seqEnd, turnId: recordedTurnId, timestamp, item, turnMetrics } of entries) {
      if (this.passOver(seqEnd, item, recordedTurnId)) {
        isAfterPause = true
        continue
      }
      const recordedAt = Date.parse(timestamp)
      const turnId = recordedTurnId ?? this.turnAt(seqStart, item)
      // The daemon puts metrics on each turn that completed, with the model at least (paseo 0.22.4 agent-manager withTurnMetrics).
      if (turnMetrics) {
        this.complete(turnId, turnMetrics)
      }
      if (this.compacted(seqEnd, item, recordedAt)) {
        continue
      }
      // The daemon keeps the time of the last event it merged into a row.
      const isMerged = seqEnd > seqStart
      const isSettled = item.type === 'tool_call' ? item.status !== 'running' : turnId !== runningTurn
      // The daemon ends a reply's row at the command.
      const isCut = isAfterPause && turnFailureIn(item, recordedTurnId === undefined) === undefined
      const cut = isCut ? this.continued(seqStart, item, turnId, recordedTurnId === undefined) : undefined
      isAfterPause = false
      if (cut && lengthen(cut, item, seqEnd)) {
        cut.endedAt = isSettled ? recordedAt : undefined
        continue
      }
      this.rows.push({
        anchor: seqStart, seqEnd, turnId, isTurnless: recordedTurnId === undefined, item,
        startedAt: isMerged ? undefined : recordedAt,
        endedAt: isMerged && isSettled ? recordedAt : undefined,
        isSteered: this.joins(item, turnId),
      })
    }
    const asked = this.rows.findIndex(row => !isFailure(row))
    if (this.rows[0]?.anchor === firstSeq && this.rows[asked]?.item.type === 'user_message') {
      this.rows.splice(0, asked)
    }
    for (const row of this.rows) {
      if (row.item.type === 'tool_call') {
        this.calls.set(row.item.callId, row)
      }
    }
  }

  /** A change of the mode pauses the goal first (`pauseGoal`). The user typed no such command, and it may come in the middle of
   * a reply, so neither it nor its answer is held, and what surrounds them goes on as if they were not there. A failure of the
   * turn is no answer, also in one row with it, and an answer that did not come before the next message is not waited for.
   * @param seq The event's place.
   * @param item Its row.
   * @param recordedTurnId Its turn as recorded; the command and its answer have none.
   * @returns Whether it was that command or the answer.
   */
  passOver(seq: number, item: Item, recordedTurnId: string | undefined): boolean {
    const isPause = isPauseSentHere(item)
    if (item.type === 'user_message') {
      this.isPausing = isPause
    }
    const isAnswer = this.isPausing && recordedTurnId === undefined && item.type === 'assistant_message' && turnFailureIn(item, true) === undefined
    if (!isPause && !isAnswer) {
      return false
    }
    this.isPausing = isPause
    this.passed.add(seq)
    this.endSeq = Math.max(this.endSeq, seq)
    const last = this.rows.at(-1)
    if (last) {
      last.seqEnd = Math.max(last.seqEnd, seq)
    }
    return true
  }

  /** The Session is made before its first message is sent, and its command may fail in between. Nobody asked for anything yet,
   * so that failure is told of only as long as there is no message: the turn of the message tells by itself how it went.
   * @returns Whether nothing but such failures is held.
   */
  isUnasked(): boolean {
    return this.rows[0]?.anchor === firstSeq && this.rows.every(isFailure)
  }

  /** @param type Kind of a message.
   * @param seq One of its events.
   * @returns The row that holds it, or undefined for one that is not held.
   */
  holding(type: 'user_message' | 'assistant_message', seq: number): HeldRow | undefined {
    if (this.passed.has(seq)) {
      return undefined
    }
    return this.rows.find(({ item, anchor, seqEnd }) => item.type === type && anchor <= seq && seq <= seqEnd)
  }

  /** The daemon records no turn for the history of a conversation made in a terminal, and none for why a turn failed. There
   * a message of the user starts a turn, and what follows it belongs to that turn. A failure ends the turn before it, unless
   * that one is over: Claude Code may stop later, between turns, and then the failure stands for itself.
   * @param seq The first event of a new row.
   * @param item The row.
   * @returns The turn it belongs to.
   */
  private turnAt(seq: number, item: Item): string {
    const last = this.rows.at(-1)
    const isFailed = turnFailureIn(item, true) !== undefined
    const hasEnded = last !== undefined && (this.completed.has(last.turnId) || this.stopped.has(last.turnId))
    const isOver = hasEnded || (last !== undefined && isFailure(last))
    const isOwnTurn = last === undefined || item.type === 'user_message' || item.type === 'provider_switch' || (isFailed && isOver)
    return isOwnTurn ? `${this.epoch}:${String(seq)}` : last.turnId
  }

  /** @param turnId A turn that ran to its end, or undefined when the daemon does not name it: then it is the newest one.
   * @param metrics What the daemon tells of it.
   * @returns The turn's end, when it tells what the turn used or ran on.
   */
  complete(turnId: string | undefined, metrics: readonly AgentMetric[] = []): Row | undefined {
    const id = turnId ?? this.rows.at(-1)?.turnId
    if (id === undefined) {
      return undefined
    }
    this.completed.add(id)
    const usage = usageIn(metrics)
    if (usage) {
      this.usages.set(id, usage)
    }
    const model = modelIn(metrics)
    if (model !== undefined) {
      this.models.set(id, model)
    }
    return this.end(id)
  }

  /** @returns Rows in display order. */
  held(): readonly HeldRow[] {
    return this.rows
  }

  /** @param item A new row.
   * @param turnId Its turn.
   * @returns Whether it is a user message in a turn the agent is already at work on. Queued messages start one together.
   */
  private joins(item: Item, turnId: string): boolean {
    return item.type === 'user_message'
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
    return this.end(id)
  }

  /** @param turnId The turn a row belongs to.
   * @returns Whether the user stopped this turn.
   */
  wasStopped(turnId: string): boolean {
    return this.stopped.has(turnId)
  }

  /** @param turnId A turn that got another row.
   * @returns The turn's end where it stands now, when there is one to tell.
   */
  end(turnId: string | undefined): Row | undefined {
    return this.ends().find(row => row.turn === turnId)
  }

  /** @param callId Call something became known of.
   * @param note What is known of it now.
   * @returns Its row, when it is held.
   */
  annotate(callId: string, note: CallNote): HeldRow | undefined {
    this.notes.set(callId, note)
    return this.calls.get(callId)
  }

  /** @returns The task each call started. */
  get started(): ReadonlyMap<string, TaskId> {
    return this.tasks
  }

  /** @param tasks The task each call started, as far as it is known now.
   * @returns The rows of calls it was not known of before.
   */
  link(tasks: ReadonlyMap<string, TaskId>): HeldRow[] {
    const isNew = ([callId]: readonly [string, TaskId]) => !this.tasks.has(callId)
    const found = [...tasks].filter(isNew).map(([callId]) => this.calls.get(callId))
    this.tasks = tasks
    return found.filter(row => row !== undefined)
  }

  /** @returns Recorded stops, timing and metrics after each turn's last row. */
  ends(): Row[] {
    return [...new Set([...this.stopped, ...this.usages.keys(), ...this.models.keys(), ...this.times.keys()])].flatMap((turnId) => {
      const usage = this.usages.get(turnId)
      const modelId = this.models.get(turnId)
      const reason = this.stopped.has(turnId) ? 'cancelled' : 'end_turn'
      const last = this.rows.findLast(row => row.turnId === turnId)
      if (!last) return []
      return [{
        id: brandString<ItemId>(`${this.epoch}:${turnId}:end`), turn: brandString<TurnId>(turnId), order: last.anchor + turnEndOffset,
        ...this.times.get(turnId),
        item: { kind: 'turn-end', reason, ...(usage ? { usage } : {}), ...(modelId === undefined ? {} : { modelId }) },
      }]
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
   * @param recordedTurnId Its turn as recorded.
   * @param time When it was recorded.
   * @returns The row it changed or started.
   */
  fold(seq: number, item: Item, recordedTurnId: string | undefined, time: number): HeldRow {
    this.endSeq = seq
    const turnId = recordedTurnId ?? this.turnAt(seq, item)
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
    const isTurnless = recordedTurnId === undefined
    const continued = turnFailureIn(item, isTurnless) === undefined ? this.continued(seq, item, turnId, isTurnless) : undefined
    if (continued && lengthen(continued, item, seq)) {
      return continued
    }
    const isSteered = this.joins(item, turnId)
    const row: HeldRow = { anchor: seq, seqEnd: seq, turnId, isTurnless, startedAt: time, endedAt: undefined, isSteered, item }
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
  private continued(seq: number, item: Item, turnId: string, isTurnless: boolean): HeldRow | undefined {
    const last = this.rows.at(-1)
    if (!last) {
      return undefined
    }
    const isAdjacent = last.seqEnd + 1 === seq
    const isReasoning = last.item.type === 'reasoning' && item.type === 'reasoning' && last.turnId === turnId
    if (isAdjacent && (isReasoning || continuesReply(last, item, turnId, isTurnless))) {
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
    const isSameReply = previous.item.messageId === item.messageId && continuesReply(previous, item, turnId, isTurnless)
    return isSameReply && coveredThrough + 1 === seq ? previous : undefined
  }
}

/** @param agent The agent served.
 * @param rows What the reader holds.
 * @param row One of its rows.
 * @returns The public row, or undefined when it is not shown.
 */
export function publicRow(agent: PaseoAgent, rows: TimelineRows, row: HeldRow): Row | undefined {
  const id = `${rows.epoch}:${String(row.anchor)}`
  const isStopped = rows.wasStopped(row.turnId)
  const item = conversationItem(row.item, id, {
    ...agent, serverId: rows.serverId, isOwnAccount: rows.isOwnAccount, isTurnless: row.isTurnless, isSteered: row.isSteered, isStopped,
    notes: rows.notes, moves: rows.moves, tasks: rows.started, metadata: rows.metadata,
  })
  if (item === undefined) return undefined
  const times = item.kind === 'error' ? rows.times.get(row.turnId) : row
  return {
    id: brandString<ItemId>(id), turn: brandString<TurnId>(row.turnId), order: row.anchor, item,
    ...times?.startedAt === undefined ? {} : { startedAt: times.startedAt },
    ...times?.endedAt === undefined ? {} : { endedAt: times.endedAt },
    ...(row.item.type === 'assistant_message' || row.item.type === 'user_message'
      ? { position: { epoch: rows.epoch, seq: row.seqEnd, anchorSeq: row.anchor },
        ...row.item.messageId && { nativeMessageId: row.item.messageId } }
      : {}),
  }
}

/** @param agent The agent served.
 * @param rows Held rows.
 * @returns Those that are shown.
 */
export function publicRows(agent: PaseoAgent, rows: TimelineRows): Row[] {
  const shown = rows.held().map(row => publicRow(agent, rows, row)).filter(row => row !== undefined)
  return [...shown, ...rows.ends()].sort((a, b) => a.order - b.order)
}

/** @param generation Connection the reader follows.
 * @param rows What it holds.
 * @returns Its position, bound to the connection and timeline.
 */
export function cursorOf(generation: number, rows: TimelineRows): Cursor {
  return brandString<Cursor>(`${String(generation)}:${rows.epoch}:${String(rows.endSeq)}`)
}
