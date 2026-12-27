/** History and live rows follow the same fold, including untagged provider output. */
import { expect, it } from 'vitest'
import { agentSnapshot, timelinePage, timelineRow } from '@openatelier/backend-client/testing'
import type { AgentTimelineItem, FetchAgentTimelinePayload } from '@openatelier/backend-contract'
import { TimelineSync } from '../src/client/timeline-sync/sync.ts'
import { TimelineFold } from '../src/client/timeline-sync/fold.ts'
import { TurnLog } from '../src/client/timeline-sync/turns.ts'

const agentId = 'agent-1'
const epoch = 'epoch-1'
const question = { type: 'user_message', messageId: 'prompt', text: 'go' } as const
const reply = { type: 'assistant_message', text: 'ok', messageId: 'reply' } as const
const thinking = { type: 'reasoning', text: 'why' } as const
const command = { type: 'tool_call', callId: 'call', name: 'shell', detail: { type: 'shell', command: 'pwd' }, status: 'running', error: null } as const
const snapshot = { kind: 'snapshot' as const, value: { agentIds: [agentId], requestId: 'watch' } }

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('Expected a read')
  return value
}

function page(start: number, items: AgentTimelineItem[], direction: FetchAgentTimelinePayload['direction'] = 'tail') {
  const maxSeq = start + items.length - 1
  return timelinePage(items, { direction, hasOlder: start > 1, window: { minSeq: start, maxSeq, nextSeq: maxSeq + 1 } })
}

it('prepends three pages while streaming, then removes just the rewound interval', () => {
  const sync = new TimelineSync(agentId)
  sync.accept(required(sync.watch(snapshot)), page(7, [question, reply]))
  for (const start of [5, 3, 1]) {
    const read = required(sync.older())
    expect(read).toEqual({ direction: 'before', projection: 'projected', wholeTurns: true, limit: 40, cursor: { epoch, seq: start + 2 } })
    expect(sync.older()).toBeUndefined()
    if (start === 5) sync.watch({ kind: 'update', value: timelineRow(question, 9) })
    expect(sync.acceptOlder(read, page(start, [question, reply], 'before'))).toBe(true)
  }
  expect(sync.hasOlder).toBe(false)
  sync.watch({ kind: 'update', value: timelineRow(reply, 10) })
  sync.watch({ kind: 'update', value: { type: 'agent.timeline.rewind', payload: { agentId, epoch, seq: 11, retireFromSeq: 9 } } })
  expect(sync.entries.map(row => row.seqStart)).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
  expect(sync.cursor?.seq).toBe(11)
})

it('drops retired anchors from an older read and ignores a page overtaken by replacement', () => {
  const sync = new TimelineSync(agentId)
  sync.accept(required(sync.watch(snapshot)), page(7, [question]))
  const older = required(sync.older(true))
  expect(older.limit).toBe(200)
  sync.watch({ kind: 'update', value: { type: 'agent.timeline.rewind', payload: { agentId, epoch, seq: 8, retireFromSeq: 6 } } })
  sync.acceptOlder(older, page(5, [question, reply], 'before'))
  expect(sync.entries.map(row => row.seqStart)).toEqual([5])
  const stale = required(sync.older())
  sync.accept(sync.replace(), page(3, [reply]))
  expect(sync.acceptOlder(stale, page(2, [question], 'before'))).toBe(false)
  const reset = required(sync.older())
  expect(sync.acceptOlder(reset, timelinePage([], { reset: true }))).toBe(false)
  expect(sync.replacement).toMatchObject({ direction: 'tail' })
})

function tagged(items: AgentTimelineItem[]) {
  return timelinePage(items).entries.map(row => ({ ...row, turnId: 'turn' }))
}

it('folds just the edited turn, joining across a notice only for the same assistant id', () => {
  const fold = new TimelineFold()
  const notice = { type: 'notification', level: 'info', message: 'hi' } as const
  const entries = [...tagged([question, reply]), ...tagged([question, reply, notice, reply, command, reply]).map(row => ({
    ...row, turnId: 'next', seqStart: row.seqStart + 2, seqEnd: row.seqEnd + 2,
  }))]
  const first = fold.foldRows(epoch, entries)[0]
  const change = entries.map(row => row.seqStart === 6 ? { ...row, item: { ...reply, text: '!' } } : row)
  const rows = fold.foldRows(epoch, change)
  expect(rows[0]).toBe(first)
  expect(rows.map(row => row.item)).toEqual([question, reply, question, { ...reply, text: 'ok!' }, notice, command, reply])
  expect(rows[3]?.id).toBe('epoch-1/4')
})

it('does not revisit a long prefix for an appended chunk', () => {
  const fold = new TimelineFold()
  const rows = tagged(Array.from({ length: 10_001 }, () => reply))
  const last = rows.pop()
  const history = rows.map((row, index) => ({ ...row, turnId: String(index) }))
  const before = fold.foldRows(epoch, history)[0]
  Object.defineProperty(history, 0, { get() { throw new Error('read the first row again') } })
  history.push({ ...required(last), turnId: '9999' })
  const after = fold.foldRows(epoch, history)
  expect(after[0]).toBe(before)
  expect(after.at(-1)?.item).toEqual({ ...reply, text: 'okok' })
})

it.each(['claude', 'codex'] as const)('reads the %s finish from the final reply, not the first row', (provider) => {
  const entries = tagged(provider === 'claude' ? [question, thinking, reply] : [question, reply])
  const labels = provider === 'claude' ? ['Model', 'Elapsed', 'TTFT', 'Steps', 'Tokens', 'Cache'] : ['Model']
  const metrics = labels.map(label => ({ label, value: 'value' }))
  const rows = entries.map(row => ({ ...row, provider, turnMetrics: row.item.type === 'assistant_message' ? metrics : undefined }))
  expect(new TurnLog().resolve(rows)).toMatchObject({ kind: 'completed', metrics })
})

it.each(['claude', 'codex'] as const)('keeps the untagged %s system failure in the preceding turn', (provider) => {
  const fail = { type: 'assistant_message', text: '[System Error] You have used up your allowance.\n\ncode: usageLimitExceeded' } as const
  const entries = timelinePage([question, fail]).entries.map((row, index) => ({ ...row, provider, turnId: index === 0 ? 'turn' : undefined }))
  const rows = new TimelineFold().foldRows(epoch, entries)
  expect(rows[0]?.turn).toBe(rows[1]?.turn)
  const log = new TurnLog()
  log.record({ type: 'turn_failed', provider, turnId: 'turn', error: 'second failure' })
  expect(log.resolve(rows)).toMatchObject({ kind: 'error', reason: 'You have used up your allowance.', original: 'code: usageLimitExceeded' })
  expect(new TurnLog().resolve(rows)).toMatchObject({ kind: 'error', reason: 'You have used up your allowance.' })
})

it('keeps the final untagged Claude tool and does not infer why a historical turn stopped', () => {
  const entries = [...tagged([question, thinking, command]), ...page(4, [{ ...command, status: 'canceled' }]).entries]
  const rows = new TimelineFold().foldRows(epoch, entries)
  expect(rows).toHaveLength(3)
  expect(rows.at(-1)?.turn).toBe(rows[0]?.turn)
  expect(rows.at(-1)?.item).toMatchObject({ status: 'canceled' })
  expect(new TurnLog().resolve(rows)).toMatchObject({ kind: 'interrupted', disconnected: false })
})

it.each(['claude', 'codex'] as const)('distinguishes live %s cancellation from interruption only until reopen', (provider) => {
  const rows = tagged([question, provider === 'claude' ? thinking : reply, command]).map(row => ({ ...row, provider }))
  const log = new TurnLog()
  log.snapshot(agentSnapshot({ activeTurn: { turnId: 'turn', startedAt: null }, status: 'running' }))
  log.connection('online')
  log.connection('reconnecting')
  expect(log.resolve(rows).kind).toBe('running')
  log.snapshot(agentSnapshot())
  expect(log.resolve(rows)).toMatchObject({ kind: 'interrupted', disconnected: true })
  expect(new TurnLog().resolve(rows)).toMatchObject({ kind: 'interrupted', disconnected: false })
  log.record({ type: 'turn_canceled', turnId: 'turn', provider, reason: 'interrupted' })
  expect(log.resolve(rows).kind).toBe('aborted')
})

it('leaves imported history unknown and treats a marked reply as text if it has a message id', () => {
  const entries = timelinePage([question, { ...reply, text: '[System Error] example' }]).entries
  const log = new TurnLog()
  expect(log.resolve(entries).kind).toBe('unknown')
  const rows = tagged([question, reply])
  log.record({ type: 'turn_completed', provider: 'codex', turnId: 'turn' })
  expect(log.resolve(rows).kind).toBe('completed')
  log.record({ type: 'turn_failed', provider: 'codex', turnId: 'turn', error: 'failed', diagnostic: 'details' })
  expect(log.resolve(rows)).toMatchObject({ kind: 'error', reason: 'failed', original: 'details' })
})

it('keeps an untagged failure separate from a partial reply and remembers the turn across untagged rows', () => {
  const failure = { type: 'assistant_message', text: '[System Error] unavailable' } as const
  const middle = page(2, [reply, failure]).entries
  const rows = new TimelineFold().foldRows(epoch, [
    ...tagged([question]), ...middle, ...page(4, [reply]).entries.map(row => ({ ...row, turnId: 'next' })),
  ])
  expect(rows.map(row => row.turn)).toEqual([1, 1, 1, 4])
  expect(rows.map(row => row.item)).toEqual([question, reply, failure, reply])
})

it('does not conflate unrelated tools or split a steer inside one turn', () => {
  const entries = tagged([question, command, { ...question, clientMessageId: 'steer' }])
  const rows = new TimelineFold().foldRows(epoch, [...entries, ...page(4, [{ ...command, callId: 'other' }]).entries])
  expect(rows.map(row => row.turn)).toEqual([1, 1, 1, 1])
  expect(rows.map(row => row.id)).toEqual(['prompt', 'epoch-1/2', 'steer', 'epoch-1/4'])
})

it.each([
  ['canceled', 'failed', 'canceled'],
  ['failed', 'canceled', 'failed'],
  ['running', 'failed', 'failed'],
  ['completed', 'canceled', 'completed'],
  ['canceled', 'completed', 'canceled'],
  ['completed', 'running', 'completed'],
] as const)('merges a tagged %s call followed by an untagged %s into one %s result', (first, last, expected) => {
  function update(status: typeof first): AgentTimelineItem {
    if (status === 'failed') return { ...command, status, error: 'failed output' }
    return { ...command, status }
  }
  const entries = [...tagged([question, update(first)]), ...page(3, [update(last)]).entries]
  const rows = new TimelineFold().foldRows(epoch, entries)
  expect(rows).toHaveLength(2)
  expect(rows[1]).toMatchObject({
    turnId: 'turn', seqStart: 2, seqEnd: 3,
    item: { status: expected, error: expected === 'failed' ? 'failed output' : null },
  })
})
