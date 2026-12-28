/** Merge native timeline projections by source coverage and live fragments by turn. */
import type { AgentTimelineItem, FetchAgentTimelinePayload } from '@openatelier/contracts-backend'
import type { ChatRow } from './types.ts'

type Entry = FetchAgentTimelinePayload['entries'][number]

function covers(entry: Entry, seq: number): boolean {
  if (!entry.sourceSeqRanges.length) return seq >= entry.seqStart && seq <= entry.seqEnd
  return entry.sourceSeqRanges.some(range => seq >= range.startSeq && seq <= range.endSeq)
}

function continuation(rows: readonly ChatRow[], entry: Entry): number {
  const { item, turnId } = entry
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i]!
    const previous = row.item
    if (row.turnId !== turnId || previous.type === 'user_message') break
    if (item.type === 'tool_call') {
      if (previous.type === 'tool_call' && previous.callId === item.callId) return i
      continue
    }
    if (row.seqEnd + 1 !== entry.seqStart) break
    if (item.type === 'reasoning' && previous.type === item.type) return i
    if (item.type === 'assistant_message' && previous.type === item.type && previous.messageId === item.messageId) {
      if (!item.messageId && (item.text.startsWith('[System Error] ') || previous.text.startsWith('[System Error] '))) break
      return i
    }
    break
  }
  return -1
}

function merge(row: ChatRow, entry: Entry): ChatRow {
  const ranges = row.sourceSeqRanges.slice()
  for (const range of entry.sourceSeqRanges) {
    const last = ranges.at(-1)
    if (last && range.startSeq <= last.endSeq + 1) {
      ranges[ranges.length - 1] = { ...last, endSeq: Math.max(last.endSeq, range.endSeq) }
    } else ranges.push(range)
  }
  const old = row.item
  const next = entry.item
  let item: AgentTimelineItem = next
  let reason: Entry['collapsed'][number] = 'tool_lifecycle'
  if (next.type === 'assistant_message' && old.type === next.type) {
    item = { ...old, text: old.text + next.text }
    reason = 'assistant_merge'
  } else if (next.type === 'reasoning' && old.type === next.type) {
    item = { ...old, text: old.text + next.text }
    reason = 'reasoning_merge'
  } else if (next.type === 'tool_call' && old.type === next.type) {
    item = { ...old, ...next, detail: next.detail.type === 'unknown' ? old.detail : next.detail }
    if (old.metadata || next.metadata) item.metadata = { ...old.metadata, ...next.metadata }
  }
  const collapsed = [...new Set([...row.collapsed, ...entry.collapsed, reason])]
  return {
    ...row, item, timestamp: entry.timestamp, seqEnd: Math.max(row.seqEnd, entry.seqEnd),
    sourceSeqRanges: ranges, collapsed, turnMetrics: entry.turnMetrics ?? row.turnMetrics,
  }
}

/**
 * @param held - Previously displayed rows, or an empty array for a fresh tail.
 * @param epoch - Timeline generation used for stable display keys.
 * @param entries - Projected page or one contiguous live delivery.
 * @returns A new list that shares unchanged rows. A projection can cover positions beyond its page cursor.
 */
export function project(held: readonly ChatRow[], epoch: string, entries: readonly Entry[]): readonly ChatRow[] {
  if (!entries.length) return held
  const rows = held.filter(row => !entries.some(entry => entry.seqEnd >= row.seqEnd && covers(entry, row.seqStart)))
  for (const entry of entries) {
    if (rows.some(row => row.seqEnd >= entry.seqEnd && covers(row, entry.seqStart))) continue
    const index = continuation(rows, entry)
    if (index >= 0) rows[index] = merge(rows[index]!, entry)
    else rows.push({ ...entry, id: epoch + '/' + entry.seqStart })
  }
  return rows.sort((a, b) => a.seqStart - b.seqStart)
}
