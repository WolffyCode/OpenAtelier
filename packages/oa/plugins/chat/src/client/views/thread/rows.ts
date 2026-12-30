/** Merge native timeline projections by source coverage and live fragments by turn. */
import type { AgentStreamMessage, AgentTimelineItem, FetchAgentTimelinePayload as Page } from '@openatelier/contracts-backend'
import type { LiveItem } from '../../model/types.ts'

type Entry = Page['entries'][number]
export type ChatRow = Entry & { id: string; compacting?: true }

/** What a row was put together from, latest first. */
type Source = { entry: Entry; before?: Source | undefined }
const sources = new WeakMap<ChatRow, Source>()
const fragments = new WeakMap<AgentStreamMessage, Entry>()

function covers(entry: Entry, seq: number): boolean {
  if (!entry.sourceSeqRanges.length) return seq >= entry.seqStart && seq <= entry.seqEnd
  return entry.sourceSeqRanges.some(range => seq >= range.startSeq && seq <= range.endSeq)
}

function continuation(rows: readonly ChatRow[], entry: Entry): number {
  const { item, turnId } = entry
  if (item.type === 'compaction' && item.status === 'completed') {
    return rows.findLastIndex(row => row.item.type === 'compaction' && row.item.status === 'loading' &&
      (!row.turnId || !turnId || row.turnId === turnId))
  }
  if (item.type === 'tool_call') {
    return rows.findLastIndex(row => row.turnId === turnId && row.item.type === 'tool_call' && row.item.callId === item.callId)
  }
  const last = rows.at(-1)
  if (!last) return -1
  if (item.type === 'reasoning') {
    return last.item.type === 'reasoning' && last.turnId === turnId && last.seqEnd + 1 === entry.seqStart ? rows.length - 1 : -1
  }
  if (item.type !== 'assistant_message') return -1
  let end = last.seqEnd
  for (let index = rows.length - 1; index >= 0; index--) {
    const row = rows[index]!
    end = Math.max(end, row.seqEnd)
    if (row.item.type === 'notification' || row.item.type === 'plugin') {
      if (item.messageId === undefined) return -1
      continue
    }
    if (row.turnId !== turnId || row.item.type !== 'assistant_message' || end + 1 !== entry.seqStart) return -1
    if (item.messageId !== undefined && row.item.messageId !== item.messageId) return -1
    return index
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
  let reason: Entry['collapsed'][number] | undefined
  if (next.type === 'assistant_message' && old.type === next.type) {
    item = { ...old, text: old.text + next.text }
    reason = 'assistant_merge'
  } else if (next.type === 'reasoning' && old.type === next.type) {
    item = { ...old, text: old.text + next.text }
    reason = 'reasoning_merge'
  } else if (next.type === 'compaction' && old.type === next.type) {
    item = { ...old, ...next, trigger: next.trigger ?? old.trigger, preTokens: next.preTokens ?? old.preTokens }
  } else if (next.type === 'tool_call' && old.type === next.type) {
    reason = 'tool_lifecycle'
    // A record without its detail must not keep the others from the page.
    item = { ...old, ...next, detail: old.detail?.type !== 'unknown' && next.detail?.type === 'unknown' ? old.detail : next.detail }
    if (old.metadata || next.metadata) item.metadata = { ...old.metadata, ...next.metadata }
  }
  const collapsed = [...new Set([...row.collapsed, ...entry.collapsed, ...(reason ? [reason] : [])])]
  const merged = {
    ...row, item, timestamp: entry.timestamp, seqEnd: Math.max(row.seqEnd, entry.seqEnd),
    sourceSeqRanges: ranges, collapsed, ...(entry.turnMetrics && { turnMetrics: entry.turnMetrics }),
  }
  sources.set(merged, { entry, before: sources.get(row) })
  return merged
}

function project(held: readonly ChatRow[], epoch: string, entries: readonly Entry[]): readonly ChatRow[] {
  if (!entries.length) return held
  const rows = held.slice()
  for (const entry of entries) {
    const index = continuation(rows, entry)
    if (index >= 0) rows[index] = merge(rows[index]!, entry)
    else {
      const row = { ...entry, id: epoch + '/' + entry.seqStart }
      sources.set(row, { entry })
      rows.push(row)
    }
  }
  return rows
}

function fragment(message: AgentStreamMessage): Entry {
  const known = fragments.get(message)
  if (known) return known
  const { event, seq, timestamp } = message.payload
  if (event.type !== 'timeline' || seq === undefined) throw new Error('Expected a sequenced timeline event')
  const entry: Entry = { item: event.item, provider: event.provider, timestamp, turnId: event.turnId,
    ...(event.turnMetrics && { turnMetrics: event.turnMetrics }), seqStart: seq, seqEnd: seq,
    sourceSeqRanges: [{ startSeq: seq, endSeq: seq }], collapsed: [] }
  fragments.set(message, entry)
  return entry
}

// A projected tool may own non-adjacent positions, even beyond the page cursor.
function ordered(pages: readonly Page[], live: readonly LiveItem[]) {
  const entries = new Map<number, Entry>()
  for (const message of live) {
    if (message.type === 'agent.timeline.rewind') continue
    const entry = fragment(message)
    entries.set(entry.seqStart, entry)
  }
  for (const page of pages) {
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

type Turn = { running: boolean; turnId?: string }
type Projection = {
  live: readonly LiveItem[]
  rows: readonly ChatRow[]
  last: number
  pending: number
  visible: readonly ChatRow[]
}

/** A turn can stop without changing the page or live arrays. Only the pending row depends on that state. */
function showPending(current: Projection, turn?: Turn, previous?: Projection) {
  const { rows, pending } = current
  const row = rows[pending]
  if (row?.item.type !== 'compaction' || row.item.status !== 'loading' || !turn?.running ||
      (turn.turnId && row.turnId && row.turnId !== turn.turnId)) {
    current.visible = rows
  } else if (!current.visible[pending]?.compacting) {
    const known = previous?.rows[pending] === row ? previous.visible[pending] : undefined
    const active = known?.compacting ? known : { ...row, compacting: true as const }
    sources.set(active, sources.get(row)!)
    current.visible = rows.with(pending, active)
  }
  return current.visible
}
const projections = new WeakMap<readonly Page[], Projection>()

/** Reuse the immutable prefix of a live delivery. A new page can replace any part of it. */
export function displayRows(pages: readonly Page[], live: readonly LiveItem[], turn?: Turn): readonly ChatRow[] {
  const previous = projections.get(pages)
  if (previous?.live === live) return showPending(previous, turn)
  const epoch = pages.at(-1)?.epoch ?? live[0]?.payload.epoch ?? ''
  const suffix = previous && previous.live.length < live.length && previous.live.every((item, i) => item === live[i])
    ? live.slice(previous.live.length) : undefined
  const append = previous && suffix && suffix.every(({ payload }, i) => payload.seq === previous.last + i + 1)
  const changes = append ? suffix : live
  const entries = append ? changes.filter(item => item.type === 'agent_stream').map(fragment) : ordered(pages, live)
  const projected = project(append ? previous.rows : [], epoch, entries)
  const retirements = append ? [] : pages.flatMap(page => page.retirements ?? [])
  for (const item of changes) {
    if (item.type === 'agent.timeline.rewind') retirements.push(item.payload)
  }
  const rows = retirements.length ? projected.filter(row => !retirements.some(
    ({ retireFromSeq, seq }) => retireFromSeq <= row.seqStart && row.seqStart < seq)) : projected
  const end = entries.reduce((seq, row) => Math.max(seq, row.seqEnd), append ? previous.last : 0)
  const last = retirements.reduce((seq, retirement) => Math.max(seq, retirement.seq), end)
  const pending = append && !retirements.length && !entries.some(entry => entry.item.type === 'compaction')
    ? previous.pending : rows.findLastIndex(row => row.item.type === 'compaction')
  const current = { live, rows, last, pending, visible: rows }
  projections.set(pages, current)
  return showPending(current, turn, previous)
}

/** A new page puts every row together again. Those made of the same parts stay the same objects, so only the others are drawn. */
export function reuseRows(held: readonly ChatRow[], rows: readonly ChatRow[]): readonly ChatRow[] {
  const known = new Map(held.map(row => [row.id, row]))
  return rows.map((row) => {
    const old = known.get(row.id)
    if (!old || old === row || old.compacting !== row.compacting) return row
    let left = sources.get(old)
    let right = sources.get(row)
    while (left && left.entry === right?.entry) {
      left = left.before
      right = right.before
    }
    return left || right ? row : old
  })
}
