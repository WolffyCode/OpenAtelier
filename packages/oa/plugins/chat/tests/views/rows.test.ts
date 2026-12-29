import assert from 'node:assert/strict'
import test from 'node:test'
import type { AgentStreamMessage, AgentTimelineItem, FetchAgentTimelinePayload as Page, SessionOutboundMessage, ToolCallTimelineItem } from '@openatelier/contracts-backend'
import { displayRows } from '../../src/client/views/thread/rows.ts'
import { answer, entry, id, page, prompt } from '../model/entries.ts'

function live(row: Page['entries'][number]): AgentStreamMessage {
  const { timestamp, turnId, item, provider, turnMetrics, seqStart: seq } = row
  return { type: 'agent_stream', payload: { timestamp, epoch: 'one', agentId: id, seq,
    event: { type: 'timeline', turnId, item, provider, turnMetrics } } }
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

type Entry = Page['entries'][number]
const notice: AgentTimelineItem = { type: 'notification', level: 'info', message: '消息' }
const plugin: AgentTimelineItem = { type: 'plugin', pluginId: 'demo', kind: 'item', id: 'n', version: 1, data: {} }
const text = (text: string): AgentTimelineItem => ({ type: 'assistant_message', text })
const tool: ToolCallTimelineItem = { type: 'tool_call', callId: 'x', name: 'demo', status: 'running', error: null,
  detail: { type: 'unknown', input: { path: 'a' }, output: null } }
const done: ToolCallTimelineItem = { ...tool, status: 'completed',
  detail: { type: 'unknown', input: null, output: { result: '完成', receipt: 42 } } }
const metrics = [{ label: '用时', value: '12s' }]

// These are the history rows for the same original events, not another call to displayRows.
function joined(first: Entry, last: Entry, item: AgentTimelineItem, reason: Entry['collapsed'][number]): Entry {
  const a = first.seqStart
  const b = last.seqEnd
  const ranges = a + 1 === b ? [{ startSeq: a, endSeq: b }] : [...first.sourceSeqRanges, ...last.sourceSeqRanges]
  return { ...first, item, timestamp: last.timestamp, seqEnd: b, sourceSeqRanges: ranges, collapsed: [reason],
    ...(last.turnMetrics && { turnMetrics: last.turnMetrics }) }
}

function checkCuts(source: Entry[], expected: Entry[]) {
  const history = expected.map(row => ({ ...row, id: 'one/' + row.seqStart }))
  for (let end = 0; end <= source.length; end++) {
    for (let split = 0; split <= end; split++) {
      const pages = [source.slice(0, split), source.slice(split, end)].filter(part => part.length).map(part => page(part))
      const rest = source.slice(end).map(live)
      for (const updates of [rest, [...rest].reverse()]) {
        for (let count = 0; count < updates.length; count++) displayRows(pages, updates.slice(0, count))
        assert.deepEqual(displayRows(pages, updates), history, `split ${split}, live after ${end}`)
      }
    }
  }
}

test('unknown tools take the final detail verbatim, but a recognized detail survives an unknown update', () => {
  const start = entry(1, tool)
  const end = entry(2, done)
  checkCuts([start, end], [joined(start, end, done, 'tool_lifecycle')])
  const detail = { type: 'plain_text', text: 'result' } as const
  const known = entry(1, { ...tool, detail })
  checkCuts([known, end], [joined(known, end, { ...done, detail }, 'tool_lifecycle')])
})

test('a tool keeps its original anchor across user input and interleaved turns, not across a change of turn ID', () => {
  const start = entry(1, tool)
  const input = entry(2, prompt('interruption'))
  const other = { ...entry(3, answer('other')), turnId: 'other' }
  const end = entry(4, done)
  checkCuts([start, input, other, end], [joined(start, end, done, 'tool_lifecycle'), input, other])
  const second = { ...entry(2, done), turnId: 'next' }
  checkCuts([start, second], [start, second])
})

test('adjacent text without an ID continues verbatim, including a system error prefix and turn metrics', () => {
  for (const left of [answer(' \n'), text(' \n')]) {
    assert.equal(left.type, 'assistant_message')
    const start = entry(1, left)
    const end = { ...entry(2, text('[System Error] x')), turnMetrics: metrics }
    checkCuts([start, end], [joined(start, end, { ...left, text: ' \n[System Error] x' }, 'assistant_merge')])
  }
})

for (const middle of [notice, plugin]) {
  test('only the same explicit message ID spans a contiguous ' + middle.type, () => {
    const start = entry(1, answer('\ud83d'))
    const between = entry(2, middle)
    const end = entry(3, answer('\ude42'))
    checkCuts([start, between, end], [joined(start, end, answer('🙂'), 'assistant_merge'), between])
    for (const last of [entry(3, text('')), entry(4, answer('gap')), { ...end, turnId: 'other' },
      entry(3, { type: 'assistant_message', text: 'x', messageId: 'other' })]) {
      checkCuts([start, between, last], [start, between, last])
    }
    for (const boundary of [entry(2, prompt('user')), entry(2, tool)]) {
      checkCuts([start, boundary, end], [start, boundary, end])
    }
  })
}

test('reasoning has its own collapse kind and display anchors include the epoch', () => {
  const start = entry(1, { type: 'reasoning', text: '甲' })
  const end = entry(2, { type: 'reasoning', text: '乙' })
  checkCuts([start, end], [joined(start, end, { type: 'reasoning', text: '甲乙' }, 'reasoning_merge')])
  assert.equal(displayRows([page([start], { epoch: 'two' })], [])[0]?.id, 'two/1')
})

test('rewind drops the same anchors from pages and live messages on incremental updates and a cold render', () => {
  const payload = { agentId: id, epoch: 'one', seq: 4, retireFromSeq: 2 }
  const rewind: Extract<SessionOutboundMessage, { type: 'agent.timeline.rewind' }> = { type: 'agent.timeline.rewind', payload }
  const first = entry(1, prompt('kept'))
  const pages = [page([first, entry(2, answer('退掉'))])]
  const sent = live(entry(3, prompt('removed')))
  const next = live(entry(5, answer('新')))
  const before = displayRows(pages, [sent])
  const incremental = displayRows(pages, [sent, rewind, next])
  assert.deepEqual(incremental.map(row => row.id), ['one/1', 'one/5'])
  assert.deepEqual(displayRows([...pages], [sent, rewind, next]), incremental)
  assert.deepEqual(displayRows([...pages, page([], { retirements: [payload] })], [sent, next]), incremental)
  assert.equal(before.length, 3)
})

test('mixed native history has the same rows after random page and delivery cuts', () => {
  const source = [entry(1, tool), entry(2, prompt('interruption')), entry(3, done), entry(4, answer('\ud83d')),
    entry(5, notice), entry(6, answer('\ude42')), entry(7, plugin), { ...entry(8, answer('！')), turnMetrics: metrics },
    entry(9, prompt('other')), entry(10, text('a')), entry(11, text('[System Error] b'))]
  const expected = [joined(source[0]!, source[2]!, done, 'tool_lifecycle'), source[1]!,
    { ...joined(source[3]!, source[7]!, answer('🙂！'), 'assistant_merge'),
      sourceSeqRanges: [4, 6, 8].map(seq => ({ startSeq: seq, endSeq: seq })) },
    source[4]!, source[6]!, source[8]!, joined(source[9]!, source[10]!, text('a[System Error] b'), 'assistant_merge')]
    .map(row => ({ ...row, id: 'one/' + row.seqStart }))
  let seed = 73
  function choose(count: number) {
    seed = seed * 16807 % 2147483647
    return seed % count
  }
  for (let trial = 0; trial < 200; trial++) {
    const pages: Page[] = []
    const tail = source.slice()
    const end = choose(source.length + 1)
    while (tail.length > end) pages.push(page(tail.splice(0, 1 + choose(tail.length - end))))
    const updates: AgentStreamMessage[] = []
    while (tail.length) {
      updates.push(live(tail.splice(choose(tail.length), 1)[0]!))
      displayRows(pages, updates.slice())
    }
    assert.deepEqual(displayRows(pages, updates), expected)
  }
})
