import {
  continuesTimelineTurn, findTimelineTurnFooter, isTimelineTurnTrigger,
} from '@openatelier/contracts-backend'
import type { ChatState } from '../../model/index.ts'
import type { ChatRow } from './rows.ts'

type Outcome = 'completed' | 'canceled' | 'failed'
export interface TurnLine {
  row: ChatRow
  /** The line goes above a reply, and below anything else a turn ends with. */
  isAbove: boolean
  outcome: string
  duration: string | undefined
}

export const outcomeWords: Record<Outcome, string> = { completed: '已完成', canceled: '已停止', failed: '失败' }
/** Paseo adds the reason of a failed turn as a reply that begins like this, and has no number of a message or a turn. */
const failure = '[System Error] '

const isTrigger = ({ item }: ChatRow) => isTimelineTurnTrigger(item.type === 'tool_call' ? { type: item.type, name: item.name } : { type: item.type })
const continues = (row: ChatRow, next: ChatRow) => continuesTimelineTurn(row.turnId, next.turnId, isTrigger(next))

/** The same form as the times Paseo reports. */
function formatted(milliseconds: number) {
  if (milliseconds < 50) return '<0.1s'
  const tenths = Math.round(milliseconds / 100)
  if (tenths < 600) return (tenths / 10).toFixed(1) + 's'
  const seconds = Math.round(milliseconds / 1000)
  return Math.floor(seconds / 60) + 'm ' + seconds % 60 + 's'
}

function durationOf(turn: readonly ChatRow[], metrics: ChatRow['turnMetrics']) {
  const reported = metrics?.find(({ label }) => label === 'Elapsed')
  if (reported) return reported.value
  const [first, last] = [turn[0]!, turn.at(-1)!]
  const spent = Date.parse(last.timestamp) - Date.parse(first.timestamp)
  // Without its trigger the start of the turn is not known.
  return isTrigger(first) && spent > 0 ? formatted(spent) : undefined
}

function isFailure({ item, turnId }: ChatRow) {
  return item.type === 'assistant_message' && item.messageId === undefined && turnId === undefined && item.text?.startsWith(failure)
}

/** Only what is recorded counts. A reply that was cut short looks like a whole one, and then nothing is claimed. */
function recordedOutcome(turn: readonly ChatRow[], metrics: ChatRow['turnMetrics']): Outcome | undefined {
  // Paseo stamps them on completed turns alone.
  if (metrics) return 'completed'
  const last = turn.at(-1)!
  if (isFailure(last)) return 'failed'
  if (last.item.type === 'tool_call' && last.item.status === 'canceled') return 'canceled'
}

function isActive(turn: readonly ChatRow[], { timeline, requests }: ChatState) {
  if (!timeline.running && !requests.pending.length) return false
  const { turnId } = turn.find(row => row.turnId !== undefined) ?? {}
  return timeline.turnId === undefined || turnId === undefined || timeline.turnId === turnId
}

function lineOf(turn: readonly ChatRow[], state: ChatState): TurnLine | undefined {
  const footer = findTimelineTurnFooter(turn.map((row, position) =>
    ({ position, type: row.item.type, turnId: row.turnId, isTrigger: isTrigger(row) })).reverse())
  if (footer === null) return
  const turnId = turn.find(row => row.turnId !== undefined)?.turnId
  const end = turnId === undefined ? undefined : state.timeline.ended[turnId]
  const metrics = (end?.type === 'turn_completed' ? end.metrics : undefined) ?? turn.findLast(row => row.turnMetrics)?.turnMetrics
  const outcome = end ? end.type.slice('turn_'.length) as Outcome : recordedOutcome(turn, metrics)
  const duration = durationOf(turn, metrics)
  if (!outcome && !duration) return
  const reply = turn[footer]!
  const isAbove = reply.item.type === 'assistant_message'
  return { row: isAbove ? reply : turn.at(-1)!, isAbove, outcome: outcome ? outcomeWords[outcome] : '', duration }
}

/**
 * How the turns ended that reach into a stretch of the conversation, and how long each took.
 *
 * @param rows - In order, without gaps.
 * @param from - The first row of the stretch. Its turn can begin before it.
 * @param to - Behind the last one. Its turn can end after it.
 * @param isEnd - Whether the conversation ends with these rows. Otherwise the last turn may go on.
 * @returns The rows of those turns, a line for each turn of which something is known, and where the one that runs begins.
 */
export function turnLines(rows: readonly ChatRow[], from: number, to: number, isEnd: boolean, state: ChatState) {
  // The turn before the change is looked at too. It may have been the last one, and have had no line for that.
  let start = Math.min(Math.max(0, from - 1), rows.length - 1)
  while (start > 0 && continues(rows[start - 1]!, rows[start]!)) start--
  const first = Math.max(0, start)
  const lines: TurnLine[] = []
  let active: number | undefined
  while (start >= 0 && start < Math.max(to, from + 1) && start < rows.length) {
    let end = start + 1
    while (end < rows.length && continues(rows[end - 1]!, rows[end]!)) end++
    const turn = rows.slice(start, end)
    const isLast = end === rows.length
    if (isLast && isEnd && isActive(turn, state)) active = start
    const isOpen = isLast && (!isEnd || active !== undefined)
    const line = isOpen ? undefined : lineOf(turn, state)
    if (line) lines.push(line)
    start = end
  }
  return { first, end: Math.max(first, start), lines, active }
}

/** Whether changed rows all still belong to the last turn. One turn can have thousands, and grows with every piece of text. */
export function isWithinTurn(rows: readonly ChatRow[], start: number, from: number, to: number) {
  if (from <= start) return false
  for (let index = from; index <= to && index < rows.length; index++) {
    if (!continues(rows[index - 1]!, rows[index]!)) return false
  }
  return true
}
