/** History pages and live deltas share source positions, not display row numbers. */
import type { AgentTimelineItem as Item, FetchAgentTimelinePayload as Page } from '@openatelier/backend-contract'
import { describe, expect, it } from 'vitest'
import { TimelineSync } from '../src/client/timeline-sync/sync.ts'

type Entry = Page['entries'][number]
const timestamp = '2026-01-01T00:00:00Z'
const cursor = (seq: number, epoch = 'a') => ({ epoch, seq })
const answer = (text: string) => ({ type: 'assistant_message', text, messageId: 'reply' } as const)
const prompt = (id: string) => ({ type: 'user_message', clientMessageId: id, text: 'again' } as const)
const thought = (text: string) => ({ type: 'reasoning', text } as const)

function entry(seqStart: number, item: Item, seqEnd = seqStart): Entry {
  return {
    seqStart, seqEnd, timestamp, item, provider: 'codex', turnId: 'turn',
    sourceSeqRanges: [{ startSeq: seqStart, endSeq: seqEnd }], collapsed: [],
  }
}

function live(seq: number, item: Item, epoch = 'a') {
  const payload = {
    agentId: 'chat', epoch, seq, timestamp,
    event: { type: 'timeline', provider: 'codex', turnId: 'turn', item },
  } as const
  return { kind: 'update', value: { type: 'agent_stream', payload } } as const
}

function snapshot(answer?: 'current' | 'behind') {
  const timelines = answer ? { chat: answer } : {}
  const value = { agentIds: ['chat'], requestId: 'watch', timelines }
  return { kind: 'snapshot', value } as const
}

function retirement(seq: number, retireFromSeq: number) {
  const payload = { agentId: 'chat', epoch: 'a', seq, retireFromSeq }
  return { kind: 'update', value: { type: 'agent.timeline.rewind', payload } } as const
}

const replace = { kind: 'update', value: { type: 'agent.timeline.replacement', payload: { agentId: 'chat', epoch: 'a' } } } as const

function page(entries: Entry[], options: Partial<Page> = {}): Page {
  const { epoch = 'a' } = options
  const first = entries.at(0)
  const last = entries.at(-1)
  const maxSeq = Math.max(0, ...entries.map(row => row.seqEnd))
  return {
    requestId: 'read', agentId: 'chat', agent: null, epoch, entries, projection: 'projected', direction: 'after',
    reset: false, gap: false, staleCursor: false, hasNewer: false, hasOlder: false, error: null,
    startCursor: first ? cursor(first.seqStart, epoch) : null,
    endCursor: last ? cursor(maxSeq, epoch) : null,
    window: { minSeq: first ? 1 : 0, maxSeq, nextSeq: maxSeq + 1 }, ...options,
  }
}

function requested<T>(request: T | undefined): T {
  if (request === undefined) throw new Error('Expected a history read')
  return request
}

function opened(...entries: Entry[]) {
  const sync = new TimelineSync('chat')
  sync.accept(requested(sync.watch(snapshot())), page(entries, { direction: 'tail' }))
  return sync
}

const tail = { direction: 'tail', limit: 40, wholeTurns: true, projection: 'projected' }
const after = (seq: number) => ({ ...tail, direction: 'after', cursor: cursor(seq) })

describe('opening and resuming a timeline', () => {
  it('reads the tail without a baseline and asks only for the missing suffix on reconnect', () => {
    const sync = new TimelineSync('chat')
    const first = requested(sync.watch(snapshot()))
    expect(first).toEqual(tail)
    expect(sync.accept(first, page([entry(81, answer('hello'), 120)], { direction: 'tail', hasOlder: true }))).toBeUndefined()
    expect(sync.cursor).toEqual(cursor(120))
    expect(sync.watch(snapshot('current'))).toBeUndefined()
    const read = requested(sync.watch(snapshot('behind')))
    expect(read).toEqual(after(120))
    expect(sync.accept(read, page([entry(121, prompt('next'))]))).toBeUndefined()
    expect(sync.entries.map(row => row.seqStart)).toEqual([81, 121])
    expect(sync.watch(snapshot())).toEqual(after(121))
  })

  it('keeps the displayed history until an overflowing resume gets the latest tail', () => {
    const sync = opened(entry(1, prompt('first')))
    const read = requested(sync.watch(snapshot('behind')))
    const latest = requested(sync.accept(read, page([entry(2, answer('partial'))], { hasNewer: true })))
    expect(latest).toEqual(tail)
    expect(sync.cursor).toEqual(cursor(1))
    expect(sync.entries).toEqual([entry(1, prompt('first'))])
    const recent = entry(110, prompt('recent'))
    sync.accept(latest, page([recent], { direction: 'tail', hasOlder: true }))
    expect(sync.entries).toEqual([recent])
  })

  it('recovers a gap that opens while the latest tail is in flight', () => {
    const sync = opened(entry(1, prompt('first')))
    const read = requested(sync.watch(snapshot('behind')))
    const latest = requested(sync.accept(read, page([entry(2, answer('partial'))], { hasNewer: true })))
    expect(sync.watch(live(48, prompt('missed')))).toBeUndefined()
    const next = sync.accept(latest, page([entry(45, prompt('recent'))], { direction: 'tail' }))
    expect(next).toEqual(after(45))
  })

  it('holds a live head without certifying gaps before the first page lands', () => {
    const sync = new TimelineSync('chat')
    const first = requested(sync.watch(snapshot()))
    sync.watch(live(5, answer('lo')))
    expect(sync.cursor).toBeUndefined()
    const read = requested(sync.accept(first, page([entry(3, answer('he'))], { direction: 'tail' })))
    expect(read).toEqual(after(3))
    const complete = entry(3, answer('hello'), 5)
    sync.accept(read, page([complete], { startCursor: cursor(4) }))
    expect(sync.entries).toEqual([complete])
  })

  it('does not refetch a live row covered by the initial page', () => {
    const sync = new TimelineSync('chat')
    const first = requested(sync.watch(snapshot()))
    sync.watch(live(3, answer('last')))
    const full = entry(1, answer('first to last'), 3)
    expect(sync.accept(first, page([full], { direction: 'tail' }))).toBeUndefined()
    expect(sync.entries).toEqual([full])
  })

  it('starts an empty history at one but recovers a later first event from zero', () => {
    const sync = opened()
    expect(sync.watch(live(3, answer('late')))).toEqual(after(0))
    expect(sync.entries).toEqual([])
    const other = opened()
    expect(other.watch(live(1, prompt('first')))).toBeUndefined()
    expect(other.cursor).toEqual(cursor(1))
  })
})

describe('gap recovery', () => {
  it('shares the running gap read and follows each page rather than skipping ahead', () => {
    const sync = opened(entry(7, prompt('first')))
    const read = requested(sync.watch(live(12, prompt('last'))))
    expect(read).toEqual(after(7))
    expect(sync.watch(live(13, answer('ok')))).toBeUndefined()
    expect(sync.cursor).toEqual(cursor(7))
    const next = requested(sync.accept(read, page([entry(8, thought('why'), 10)], { hasNewer: true })))
    expect(next).toEqual(after(10))
    sync.accept(next, page([entry(11, answer('yes')), entry(12, prompt('last')), entry(13, answer('ok'))]))
    sync.watch(live(13, answer('ok')))
    expect(sync.entries.map(row => row.seqStart)).toEqual([7, 8, 11, 12, 13])
  })

  it('keeps a gap discovered during a freshness check and ignores the previous ticket', () => {
    const sync = opened(entry(7, prompt('first')))
    const previous = requested(sync.watch(live(9, answer('last'))))
    const recovery = requested(sync.watch(snapshot('current')))
    expect(recovery).toEqual(after(7))
    expect(sync.fail(previous)).toBe(false)
    sync.accept(recovery, page([entry(8, thought('why')), entry(9, answer('last'))]))
    expect(sync.cursor).toEqual(cursor(9))
  })

  it('does not duplicate live rows already painted ahead of contiguous coverage', () => {
    const sync = new TimelineSync('chat')
    const first = requested(sync.watch(snapshot()))
    sync.watch(live(3, prompt('third')))
    const next = requested(sync.accept(first, page([entry(1, prompt('first'))], { direction: 'tail' })))
    sync.watch(live(2, prompt('second')))
    sync.watch(live(3, prompt('third')))
    sync.accept(next, page([entry(2, prompt('second')), entry(3, prompt('third'))]))
    expect(sync.entries.map(row => row.seqStart)).toEqual([1, 2, 3])
  })

  it('keeps intervening prompts when a projected reply replaces multiple source ranges', () => {
    const sync = opened(entry(1, prompt('one')))
    const read = requested(sync.watch(snapshot('behind')))
    sync.watch(live(2, answer('he')))
    sync.watch(live(3, prompt('two')))
    const reply = entry(2, answer('hello'), 4)
    reply.sourceSeqRanges = [{ startSeq: 2, endSeq: 2 }, { startSeq: 4, endSeq: 4 }]
    sync.accept(read, page([reply, entry(3, prompt('two'))], { endCursor: cursor(4) }))
    expect(sync.entries.map(row => row.item)).toEqual([prompt('one'), answer('hello'), prompt('two')])
    expect(sync.cursor).toEqual(cursor(4))
  })

  it('uses the covered cursor, not the last update of a projected tool', () => {
    const tool = { type: 'tool_call', name: 'read', callId: 'tool', detail: { type: 'read', filePath: 'a' }, error: null } as const
    const sync = opened(entry(1, { ...tool, status: 'running' }))
    const read = requested(sync.watch(live(4, answer('after'))))
    const done = entry(1, { ...tool, status: 'completed' }, 5)
    done.sourceSeqRanges = [{ startSeq: 1, endSeq: 2 }, { startSeq: 5, endSeq: 5 }]
    const next = requested(sync.accept(read, page([done], { startCursor: cursor(2), endCursor: cursor(2), hasNewer: true })))
    expect(next).toEqual(after(2))
    sync.accept(next, page([done, entry(3, answer('after'), 4)], { startCursor: cursor(3), endCursor: cursor(5) }))
    expect(sync.entries).toEqual([done, entry(3, answer('after'), 4)])
  })

  it('does not replay an already received prefix or move the next request backwards', () => {
    const sync = opened(entry(1, prompt('go')))
    const read = requested(sync.watch(live(4, answer('later'))))
    sync.watch(live(2, thought('one')))
    sync.watch(live(3, thought('two')))
    const next = requested(sync.accept(read, page([entry(2, thought('one'))], { hasNewer: true })))
    expect(next).toEqual(after(3))
    sync.accept(next, page([entry(2, thought('onetwothree'), 4)], { startCursor: cursor(4) }))
    expect(sync.entries).toEqual([entry(1, prompt('go')), entry(2, thought('onetwothree'), 4)])
  })
})

describe('rewinds and replacements', () => {
  it('retires anchors, not updates to earlier rows, and ignores a repeated rewind', () => {
    const earlier = entry(1, answer('kept'), 4)
    earlier.sourceSeqRanges = [{ startSeq: 1, endSeq: 1 }, { startSeq: 4, endSeq: 4 }]
    const sync = opened(earlier, entry(2, prompt('drop')), entry(3, thought('gone')))
    const rewind = retirement(5, 2)
    expect(sync.watch(rewind)).toBeUndefined()
    expect(sync.cursor).toEqual(cursor(5))
    sync.watch(live(6, prompt('new')))
    sync.watch(rewind)
    expect(sync.entries).toEqual([earlier, entry(6, prompt('new'))])
  })

  it('recovers a missing retirement and advances through an otherwise empty page', () => {
    const sync = opened(entry(1, prompt('keep')), entry(2, prompt('drop')))
    const rewind = retirement(4, 2)
    const read = requested(sync.watch(rewind))
    expect(read).toEqual(after(2))
    expect(sync.entries).toHaveLength(2)
    sync.accept(read, page([], {
      startCursor: cursor(3), endCursor: cursor(4), retirements: [rewind.value.payload], window: { minSeq: 1, maxSeq: 4, nextSeq: 5 },
    }))
    expect(sync.entries).toEqual([entry(1, prompt('keep'))])
    expect(sync.cursor).toEqual(cursor(4))
  })

  it('does not resurrect a prompt from a tail served before a live rewind', () => {
    const sync = new TimelineSync('chat')
    const first = requested(sync.watch(snapshot()))
    sync.watch(retirement(3, 2))
    const next = requested(sync.accept(first, page([entry(2, prompt('gone'))], { direction: 'tail' })))
    expect(next).toEqual(tail)
    expect(sync.entries).toEqual([])
    sync.accept(next, page([entry(4, prompt('new'))], { direction: 'tail' }))
    expect(sync.cursor).toEqual(cursor(4))
  })

  it('replaces rather than appending on a reset served for an obsolete after cursor', () => {
    const sync = opened(entry(41, prompt('old')))
    const read = requested(sync.watch(live(8, answer('new'), 'b')))
    expect(read).toEqual(after(41))
    const fresh = entry(8, answer('new'))
    sync.accept(read, page([fresh], { reset: true, staleCursor: true, epoch: 'b' }))
    expect(sync.entries).toEqual([fresh])
    expect(sync.cursor).toEqual(cursor(8, 'b'))
  })

  it('starts a new epoch at one and ignores an outstanding old read', () => {
    const sync = opened(entry(4, prompt('old')))
    const read = requested(sync.watch(snapshot('behind')))
    expect(sync.watch(live(1, prompt('new'), 'b'))).toBeUndefined()
    sync.accept(read, page([entry(5, prompt('stale'))]))
    expect(sync.cursor).toEqual(cursor(1, 'b'))
    expect(sync.entries).toEqual([entry(1, prompt('new'))])
  })

  it('replaces even a tail at the same cursor and clears coverage on an empty reset', () => {
    const sync = opened(entry(4, prompt('old')))
    const replacement = requested(sync.watch(replace))
    expect(replacement).toEqual(tail)
    const fresh = entry(4, prompt('new'))
    sync.accept(replacement, page([fresh], { direction: 'tail' }))
    expect(sync.entries).toEqual([fresh])
    sync.accept(requested(sync.watch(snapshot('behind'))), page([], { reset: true, gap: true }))
    expect(sync.entries).toEqual([])
    expect(sync.cursor).toBeUndefined()
  })
})

describe('read ownership', () => {
  it('does not count another chat or a turn boundary as a timeline entry', () => {
    const sync = opened(entry(2, prompt('go')))
    const other = live(3, answer('elsewhere')).value.payload
    const event = { type: 'turn_completed', provider: 'codex' } as const
    sync.watch({ kind: 'update', value: { type: 'agent_stream', payload: { ...other, agentId: 'other' } } })
    sync.watch({ kind: 'update', value: { type: 'agent_stream', payload: { ...other, event } } })
    expect(sync.cursor).toEqual(cursor(2))
    expect(sync.entries).toEqual([entry(2, prompt('go'))])
  })

  it('ignores results from a disconnected reader even at the same cursor', () => {
    const sync = opened(entry(1, prompt('go')))
    const abandoned = requested(sync.watch(snapshot('behind')))
    const fresh = requested(sync.watch(snapshot('behind')))
    sync.accept(abandoned, page([], { reset: true }))
    expect(sync.cursor).toEqual(cursor(1))
    sync.accept(fresh, page([entry(2, answer('yes'))]))
    expect(sync.cursor).toEqual(cursor(2))
  })

  it('preserves history on failure and retries only the failed page from the applied end', () => {
    const sync = opened(entry(1, prompt('first')))
    const gap = requested(sync.watch(live(9, answer('later'))))
    const next = requested(sync.accept(gap, page([entry(2, thought('why'))], { hasNewer: true })))
    sync.fail(next)
    expect(sync.watch(live(10, answer('last')))).toBeUndefined()
    expect(sync.cursor).toEqual(cursor(2))
    expect(sync.retry()).toEqual(after(2))
  })

  it('exposes a page error and a missing continuation cursor without applying partial data', () => {
    const sync = opened(entry(1, prompt('keep')))
    const read = requested(sync.watch(snapshot('behind')))
    expect(() => sync.accept(read, page([], { error: 'unavailable', reset: true }))).toThrow('unavailable')
    const next = requested(sync.retry())
    expect(() => sync.accept(next, page([], { hasNewer: true }))).toThrow(/cursor/i)
    expect(sync.entries).toEqual([entry(1, prompt('keep'))])
    expect(sync.retry()).toEqual(after(1))
  })
})
