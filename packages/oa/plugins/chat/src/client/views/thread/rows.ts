/** Merge native timeline projections by source coverage and live fragments by turn. */
import type { AgentStreamMessage, AgentTimelineItem, FetchAgentTimelinePayload as Page } from '@openatelier/contracts-backend'


type Entry = Page['entries'][number]
export type ChatRow = Entry & { id: string }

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

function project(held: readonly ChatRow[], epoch: string, entries: readonly Entry[]): readonly ChatRow[] {
  if (!entries.length) return held
  const rows = held.slice()
  for (const entry of entries) {
    const index = continuation(rows, entry)
    if (index >= 0) rows[index] = merge(rows[index]!, entry)
    else rows.push({ ...entry, id: epoch + '/' + entry.seqStart })
  }
  return rows
}

function fragment({ payload }: AgentStreamMessage): Entry {
  const { event, seq, timestamp } = payload
  if (event.type !== 'timeline' || seq === undefined) throw new Error('Expected a sequenced timeline event')
  return { item: event.item, provider: event.provider, timestamp, turnId: event.turnId,
    ...(event.turnMetrics && { turnMetrics: event.turnMetrics }), seqStart: seq, seqEnd: seq,
    sourceSeqRanges: [{ startSeq: seq, endSeq: seq }], collapsed: [] }
}

// A projected tool may own non-adjacent positions, even beyond the page cursor.
function ordered(pages: readonly Page[], live: readonly AgentStreamMessage[]) {
  const entries = new Map<number, Entry>()
  for (const message of live) {
    const entry = fragment(message)
    entries.set(entry.seqStart, entry)
  }
  for (const page of pages) {
    for (const retirement of page.retirements ?? []) {
      for (const seq of entries.keys()) {
        if (seq >= retirement.retireFromSeq && seq < retirement.seq) entries.delete(seq)
      }
    }
    for (const entry of page.entries) entries.set(entry.seqStart, entry)
  }
  const sorted = [...entries.values()].sort((a, b) => a.seqStart - b.seqStart)
  const projected: Entry[] = []
  return sorted.filter((entry) => {
    if (projected.some(row => row.seqEnd >= entry.seqEnd && covers(row, entry.seqStart))) return false
    if (entry.seqEnd > entry.seqStart) projected.push(entry)
    return true
  })
}

type Projection = { live: readonly AgentStreamMessage[]; rows: readonly ChatRow[]; last: number }
const projections = new WeakMap<readonly Page[], Projection>()

/** Reuse the immutable prefix of a live delivery. A new page can replace any part of it. */
export function displayRows(pages: readonly Page[], live: readonly AgentStreamMessage[]): readonly ChatRow[] {
  const previous = projections.get(pages)
  if (previous?.live === live) return previous.rows
  const epoch = pages.at(-1)?.epoch ?? live[0]?.payload.epoch ?? ''
  const append = previous && previous.live.length < live.length && previous.live.every((item, i) => item === live[i]) &&
    live.slice(previous.live.length).every(({ payload }, i) => payload.seq === previous.last + i + 1)
  const entries = append ? live.slice(previous.live.length).map(fragment) : ordered(pages, live)
  const rows = project(append ? previous.rows : [], epoch, entries)
  const last = entries.reduce((seq, row) => Math.max(seq, row.seqEnd), append ? previous.last : 0)
  projections.set(pages, { live, rows, last })
  return rows
}
