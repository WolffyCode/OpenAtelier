import assert from 'node:assert/strict'
import test from 'node:test'
import type { AgentStreamMessage, FetchAgentTimelinePayload as Page } from '@openatelier/contracts-backend'
import { displayRows } from '../../src/client/views/thread/rows.ts'
import { answer, entry, id, page, prompt } from '../model/entries.ts'

function live(row: Page['entries'][number]): AgentStreamMessage {
  const { timestamp, turnId, item, provider, seqStart: seq } = row
  return { type: 'agent_stream', payload: { timestamp, epoch: 'one', agentId: id, seq,
    event: { type: 'timeline', turnId, item, provider } } }
}

test('random page boundaries, overlapping subscriptions and reordered deliveries render one identical conversation', () => {
  const rows = [entry(1, prompt('ask')), ...Array.from('第一行\n第二行', (c, i) => entry(i + 2, answer(c)))]
  const expected = displayRows([page(rows)], [])
  assert.deepEqual(expected.map(row => row.item), [prompt('ask'), answer('第一行\n第二行')])
  let seed = 2718
  function choose(count: number) {
    seed = seed * 16807 % 2147483647
    return seed % count
  }
  for (let run = 0; run < 200; run++) {
    const pages: Page[] = []
    const end = choose(rows.length + 1)
    for (let start = 0; start < end;) {
      const next = start + 1 + choose(end - start)
      pages.push(page(rows.slice(start, next)))
      start = next
    }
    const updates = rows.slice(choose(end + 1)).map(live)
    const original = structuredClone({ pages, updates })
    const arriving: AgentStreamMessage[] = []
    const pending = [...updates, ...updates]
    const received: Page[] = []
    while (pending.length || received.length < pages.length) {
      if (!pending.length || (received.length < pages.length && choose(2))) received.push(pages[received.length]!)
      else arriving.push(pending.splice(choose(pending.length), 1)[0]!)
      displayRows(received.slice(), arriving.slice())
    }
    assert.deepEqual(displayRows(received, arriving), expected)
    assert.deepEqual({ pages, updates }, original)
  }
})

test('a tool spanning the page boundary retains intervening fragments and is never duplicated', () => {
  const start = entry(1, { type: 'tool_call', callId: 'x', name: 'read', status: 'running',
    detail: { type: 'plain_text', text: 'file' }, error: null })
  const done = entry(4, { type: 'tool_call', callId: 'x', name: 'read', status: 'completed',
    detail: { type: 'plain_text', text: 'file' }, error: null })
  const projected = { ...done, seqStart: 1, sourceSeqRanges: [...start.sourceSeqRanges, ...done.sourceSeqRanges] }
  const pages = [page([projected])]
  const updates = [live(entry(2, answer('甲'))), live(entry(3, answer('乙'))), live(done)]
  const expected = [done.item, answer('甲乙')]
  for (const initial of [[page([start])], pages]) {
    let held = displayRows(initial, [])
    for (let i = 1; i <= updates.length; i++) held = displayRows(initial, updates.slice(0, i))
    assert.deepEqual(held.map(row => row.item), expected)
    assert.deepEqual(held[0]?.sourceSeqRanges, projected.sourceSeqRanges)
  }
})

test('an appended character does not reconstruct the earlier turns or mutate the previous text', () => {
  const pages = [page([entry(1, prompt('ask'))])]
  const first = live(entry(2, answer('甲')))
  const before = displayRows(pages, [first])
  const after = displayRows(pages, [first, live(entry(3, answer('乙')))])
  assert.equal(before[0], after[0])
  assert.deepEqual(before[1]?.item, answer('甲'))
  assert.deepEqual(after[1]?.item, answer('甲乙'))
})

test('a projection beyond its cursor covers the overlapping characters but not the next one', () => {
  const pages = [page([entry(1, answer('甲乙'), 2)], { endCursor: { epoch: 'one', seq: 1 } })]
  const rows = displayRows(pages, [live(entry(2, answer('乙'))), live(entry(3, answer('丙')))])
  assert.deepEqual(rows.map(row => row.item), [answer('甲乙丙')])
})
