/** Display anchors and continuations adapted from Paseo's timeline projection (see NOTICE). */
import type { AgentTimelineItem, FetchAgentTimelinePayload, ToolCallTimelineItem } from '@openatelier/backend-contract'
import { systemFailure } from './turns.ts'

type Entry = FetchAgentTimelinePayload['entries'][number]

/** A row keeps its original anchor and the first source position of the surrounding turn. */
export type TimelineRow = Entry & { readonly id: string; readonly turn: number; readonly epoch: string }

const triggers = new Set(['heartbeat', 'agent_message', 'agent_finished', 'agent_errored', 'agent_needs_permission', 'agent_closed'])

/**
 * @param item - Source row before folding.
 * @returns Whether the daemon can start a turn with this row.
 */
export function startsTurn(item: AgentTimelineItem): boolean {
  return item.type === 'user_message' || item.type === 'provider_switch' || (item.type === 'tool_call' && triggers.has(item.name))
}

function identity(item: AgentTimelineItem, turn: number): string | undefined {
  if (item.type === 'tool_call') return `tool/${turn}/${item.callId}`
  // Live plugin updates and projected history can place a reused id in different turns; no enabled plugin emits these rows.
  if (item.type === 'plugin') return `plugin/${item.pluginId}/${item.id}`
  return undefined
}

type ToolStatus = ToolCallTimelineItem['status']

function mergeAgentToolCallStatus(existing: ToolStatus, incoming: ToolStatus): ToolStatus {
  // Unlike Paseo, keep canceled over a later failure: Claude can report both when the user stops a tool.
  if (existing === 'canceled') return 'canceled'
  if (existing === 'failed' || incoming === 'failed') return 'failed'
  if (incoming === 'canceled') return existing === 'completed' ? 'completed' : 'canceled'
  if (existing === 'completed' || incoming === 'completed') return 'completed'
  return 'running'
}

function mergeTool(previous: ToolCallTimelineItem, next: ToolCallTimelineItem, sameTurnId: boolean): ToolCallTimelineItem {
  const detail = next.detail.type === 'unknown' && previous.detail.type !== 'unknown' ? previous.detail : next.detail
  const result = { ...previous, ...next, detail }
  if (previous.metadata || next.metadata) result.metadata = { ...previous.metadata, ...next.metadata }
  // The stored projection uses the latest status for matching ids; only an untagged tail needs the display rule.
  if (sameTurnId) return result
  const status = mergeAgentToolCallStatus(previous.status, next.status)
  if (status === 'failed') return { ...result, status, error: next.error ?? previous.error }
  return { ...result, status, error: null }
}

function continuation(rows: TimelineRow[], entry: Entry): number | undefined {
  const { item } = entry
  let index = rows.length - 1
  let previous = rows[index]
  if (!previous) return undefined
  if (item.type === 'reasoning' && previous.item.type === 'reasoning' && previous.turnId === entry.turnId &&
    previous.seqEnd + 1 === entry.seqStart) return index
  if (item.type !== 'assistant_message' || systemFailure(item)) return undefined
  let covered = previous.seqEnd
  while (previous.item.type === 'notification' || previous.item.type === 'plugin') {
    if (item.messageId === undefined) return undefined
    previous = rows[--index]
    if (!previous) return undefined
    covered = Math.max(covered, previous.seqEnd)
  }
  if (previous.item.type !== 'assistant_message' || previous.turnId !== entry.turnId || systemFailure(previous.item)) return undefined
  if (item.messageId !== undefined && previous.item.messageId !== item.messageId) return undefined
  if (covered + 1 !== entry.seqStart) return undefined
  return index
}

function merge(previous: TimelineRow, entry: Entry): TimelineRow {
  const ranges = previous.sourceSeqRanges.slice()
  for (const range of entry.sourceSeqRanges) {
    const last = ranges.at(-1)
    if (last && range.startSeq <= last.endSeq + 1) {
      ranges[ranges.length - 1] = { ...last, endSeq: Math.max(last.endSeq, range.endSeq) }
    } else ranges.push(range)
  }
  const row = {
    ...previous, seqEnd: Math.max(entry.seqEnd, previous.seqEnd), timestamp: entry.timestamp, sourceSeqRanges: ranges,
    turnMetrics: entry.turnMetrics ?? previous.turnMetrics,
  }
  const { item } = entry
  let kind: Entry['collapsed'][number]
  if (item.type === 'tool_call' && previous.item.type === 'tool_call') {
    row.item = mergeTool(previous.item, item, previous.turnId === entry.turnId)
    kind = 'tool_lifecycle'
  } else if (item.type === 'plugin') {
    row.item = item
    kind = 'identity'
  } else if (item.type === 'reasoning' && previous.item.type === 'reasoning') {
    row.item = { ...previous.item, text: previous.item.text + item.text }
    kind = 'reasoning_merge'
  } else if (item.type === 'assistant_message' && previous.item.type === 'assistant_message') {
    row.item = { ...previous.item, text: previous.item.text + item.text }
    kind = 'assistant_merge'
  } else {
    throw /* plain-error: Only continuation and identity matches reach the merge. */ new Error('Unrelated timeline rows')
  }
  if (!row.collapsed.includes(kind)) row.collapsed = [...row.collapsed, kind]
  return row
}

interface Run {
  first: number
  output: number
  id: string | undefined
  anchor: number
}

/** Per-conversation fold. The source array is append-only until replaced by a page or rewind. */
export class TimelineFold {
  private source: readonly Entry[] = []
  private epoch: string | undefined
  private readonly runs: Run[] = []
  private readonly identities = new Map<string, number>()
  private readonly rows: TimelineRow[] = []
  private count = 0

  /**
   * @param epoch - Current source generation.
   * @param entries - Ordered history followed by any live fragments.
   * @param singleTurn - CLI child histories belong to one task even when they contain multiple prompts.
   * @returns The live view in anchor order; individual rows are immutable, the array is owned by this fold.
   */
  foldRows(epoch: string, entries: readonly Entry[], singleTurn = false): readonly TimelineRow[] {
    if (this.epoch !== epoch || this.source !== entries) {
      let changed = 0
      if (this.epoch === epoch) {
        while (changed < this.count && this.source[changed] === entries[changed]) changed++
      }
      if (changed < this.count) this.discardFrom(changed)
      this.source = entries
      this.epoch = epoch
    }
    for (; this.count < entries.length; this.count++) {
      const entry = entries[this.count]
      if (!entry) continue
      let run = this.runs.at(-1)
      const bothTagged = run?.id !== undefined && entry.turnId !== undefined
      const separate = bothTagged ? run?.id !== entry.turnId : startsTurn(entry.item)
      if (!run || (!singleTurn && separate)) {
        run = { first: this.count, output: this.rows.length, id: entry.turnId, anchor: entry.seqStart }
        this.runs.push(run)
      }
      run.id ??= entry.turnId
      const key = identity(entry.item, run.anchor)
      const index = key ? this.identities.get(key) : continuation(this.rows, entry)
      const previous = index === undefined ? undefined : this.rows[index]
      if (index !== undefined && previous) {
        this.rows[index] = merge(previous, entry)
        continue
      }
      if (key) this.identities.set(key, this.rows.length)
      const { item } = entry
      const messageId = item.type === 'user_message' ? item.clientMessageId ?? item.messageId : undefined
      const id = messageId ?? `${epoch}/${entry.seqStart}`
      this.rows.push({ ...entry, id, epoch, turn: run.anchor })
    }
    return this.rows
  }

  private discardFrom(changed: number): void {
    let first = this.runs.findLastIndex(run => run.first <= changed)
    // A plugin can update an earlier turn in place; undo its contribution from the original anchor.
    for (let index = changed; index < this.count; index++) {
      const item = this.source[index]?.item
      if (item?.type !== 'plugin') continue
      const position = this.identities.get(`plugin/${item.pluginId}/${item.id}`)
      if (position !== undefined) first = Math.min(first, this.runs.findLastIndex(run => run.output <= position))
    }
    const run = this.runs[first]
    if (!run) return
    this.count = run.first
    this.runs.length = first
    for (const row of this.rows.splice(run.output)) {
      const key = identity(row.item, row.turn)
      if (key) this.identities.delete(key)
    }
  }
}
