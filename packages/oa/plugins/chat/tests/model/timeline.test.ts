import { rows, type FetchOptions } from './fixtures.ts'
/** Source coverage, observation ordering and late completion tests. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { BackendError, methods } from '@openatelier/contracts-backend'
import type { AgentMessageReceipt, FetchAgentTimelinePayload as Page, ToolCallTimelineItem } from '@openatelier/contracts-backend'
import { createChatModel } from '../../src/client/model/index.ts'
import { agent, answer, entry, fixture, flush, id, opened, page, prompt, target } from './fixtures.ts'

const cursor = (seq: number) => ({ epoch: 'one', seq })
const tail = { direction: 'tail', limit: 40, wholeTurns: true, projection: 'projected' }
const after = (seq: number) => ({ ...tail, direction: 'after', cursor: cursor(seq) })
const tool = (status: 'completed' | 'running'): ToolCallTimelineItem => ({
  type: 'tool_call', name: 'read', status, error: null, callId: 'call', detail: { type: 'plain_text', text: 'path' },
})

test('subscription acknowledgement precedes tail and in-flight fragments merge once with overlapping history', async () => {
  const read = Promise.withResolvers<Page>()
  const f = fixture({ [methods.fetch]: async (_id, options) => {
    f.reads.push(options!)
    return read.promise
  } })
  const model = createChatModel({ target })
  await model.connect(f.api)
  const feed = f.feeds[0]!
  assert.deepEqual(f.calls, ['bootstrap', 'get', 'watch'])
  assert.deepEqual(f.reads, [])
  feed.snapshot()
  feed.live(4, answer('c'))
  feed.live(3, answer('b'))
  feed.live(4, answer('c'))
  feed.event({ type: 'turn_failed', provider: 'codex', turnId: 't', error: 'failure' })
  await flush()
  assert.deepEqual(f.reads, [tail])
  assert.equal(model.getSnapshot().timeline.cursor, null)
  read.resolve(page([entry(1, prompt('p')), entry(2, answer('ab'), 3)], { agent: { ...agent, status: 'running' } }))
  await flush()
  const state = model.getSnapshot()
  assert.deepEqual(rows(state).map(r => r.item), [prompt('p'), answer('abc')])
  assert.deepEqual(state.timeline.cursor, cursor(4))
  assert.equal(state.timeline.turn?.type, 'turn_failed')
  assert.equal(state.timeline.running, false)
  assert.equal(state.timeline.syncing, false)
  const [first, reply] = rows(state)
  feed.live(5, answer('d'))
  await flush()
  assert.equal(rows(model.getSnapshot())[0], first)
  assert.equal(rows(model.getSnapshot())[1]?.id, reply?.id)
  assert.deepEqual(reply?.item, answer('abc'))
  assert.deepEqual(rows(model.getSnapshot())[1]?.item, answer('abcd'))
})

test('a projected tool can cover a later sequence without consuming an intervening prompt or jumping the cursor', async () => {
  const projected = entry(1, tool('completed'), 4)
  projected.sourceSeqRanges = [{ startSeq: 1, endSeq: 1 }, { startSeq: 4, endSeq: 4 }]
  const { state, feed } = await opened({
    [methods.fetch]: async () => page([projected], { endCursor: cursor(1) }),
  })
  assert.deepEqual(state().timeline.cursor, cursor(1))
  feed.live(2, prompt('p'))
  feed.live(3, answer('a'))
  feed.live(4, tool('completed'))
  await flush()
  assert.deepEqual(state().timeline.cursor, cursor(4))
  assert.deepEqual(rows(state()).map(r => r.item), [tool('completed'), prompt('p'), answer('a')])
})

test('the same tool keeps one anchor within its turn, while a reused call id in another turn is separate', async () => {
  const { feed, state } = await opened()
  feed.live(1, tool('running'))
  feed.live(2, answer('progress'))
  await flush()
  const first = rows(state())[0]!
  feed.live(3, tool('completed'))
  feed.event({ type: 'timeline', item: tool('running'), provider: 'codex', turnId: 'next' }, 4)
  await flush()
  assert.deepEqual(rows(state()).map(r => r.item), [tool('completed'), answer('progress'), tool('running')])
  assert.equal(rows(state())[0]?.id, first.id)
  assert.deepEqual(first.item, tool('running'))
  assert.deepEqual(rows(state())[0]?.sourceSeqRanges, [{ startSeq: 1, endSeq: 1 }, { startSeq: 3, endSeq: 3 }])
})

test('a gap waits for contiguous pages, holds reordered fragments and does not infer completion', async () => {
  const reads: FetchOptions[] = []
  const next = Promise.withResolvers<Page>()
  const { state, feed } = await opened({ [methods.fetch]: async (_agentId, options) => {
    reads.push(options!)
    if (reads.length === 1) return page([entry(1, prompt('p'))])
    if (reads.length === 2) return next.promise
    return page([entry(4, answer('c'))], { direction: 'after' })
  } })
  feed.event({ type: 'turn_started', turnId: 't', provider: 'codex' })
  feed.live(6, answer('e'))
  feed.live(5, answer('d'))
  await flush()
  assert.deepEqual(reads, [tail, after(1)])
  assert.deepEqual(state().timeline.cursor, cursor(1))
  next.resolve(page([entry(2, answer('ab'), 3)], { direction: 'after', hasNewer: true }))
  await flush()
  assert.deepEqual(reads, [tail, after(1), after(3)])
  assert.deepEqual(state().timeline.cursor, cursor(6))
  assert.deepEqual(rows(state()).at(-1)?.item, answer('abcde'))
  assert.equal(state().timeline.running, true)
})

test('replacement rereads, rewind advances locally and a foreign jump follows a native reset', async () => {
  const reads: FetchOptions[] = []
  const pages = [
    page([entry(1, answer('old'))]), page([entry(1, answer('new'))]),
    page([entry(1, prompt('fresh'))], { direction: 'after', epoch: 'two', reset: true, staleCursor: true }),
    page([entry(1, prompt('other')), entry(2, answer('more'))], { direction: 'after', epoch: 'three', reset: true }),
  ]
  const { state, feed } = await opened({ [methods.fetch]: async (_agentId, options) => {
    reads.push(options!)
    return pages.shift()!
  } })
  feed.push({ kind: 'update', value: { type: 'agent.timeline.replacement', payload: { agentId: id, epoch: 'one' } } })
  await flush()
  assert.deepEqual(rows(state())[0]?.item, answer('new'))
  const rewind = { agentId: id, epoch: 'one', seq: 2, retireFromSeq: 1 }
  feed.push({ kind: 'update', value: { type: 'agent.timeline.rewind', payload: rewind } })
  await flush()
  assert.deepEqual(rows(state()), [])
  feed.push({ kind: 'update', value: { type: 'agent.timeline.rewind', payload: rewind } })
  feed.snapshot()
  await flush()
  assert.deepEqual(rows(state())[0]?.item, prompt('fresh'))
  feed.live(2, answer('more'), 'three')
  await flush()
  assert.deepEqual(rows(state()).map(r => r.item), [prompt('other'), answer('more')])
  assert.deepEqual(reads, [tail, tail, after(2), { ...after(1), cursor: { epoch: 'two', seq: 1 } }])
  assert.deepEqual(state().timeline.cursor, { epoch: 'three', seq: 2 })
})

test('reconnect checks identity, resumes from the last cursor and ignores superseded reads and errors', async () => {
  const old = Promise.withResolvers<Page>()
  const f = fixture({ [methods.fetch]: async (_agentId, options) => {
    if (options!.direction === 'after') return old.promise
    return page([entry(1, prompt('p'))])
  } })
  const model = createChatModel({ target })
  const ended = new AbortController()
  await model.connect(f.api, ended.signal)
  const feed = f.feeds[0]!
  feed.snapshot({ ...agent, status: 'running' })
  await flush()
  feed.live(3, answer('lost'))
  await flush()
  model.commands.composer.setText('keep')
  ended.abort()
  assert.equal(model.getSnapshot().session.connection, 'oa:offline')
  assert.equal(model.getSnapshot().timeline.running, true)
  assert.equal(rows(model.getSnapshot()).length, 1)
  assert.equal(feed.releases, 1)
  const second = fixture({ [methods.fetch]: async (_agentId, options) => {
    second.reads.push(options!)
    return page([entry(2, answer('recovered'), 3)], { direction: 'after' })
  } })
  await model.connect(second.api)
  assert.deepEqual(second.calls, ['bootstrap', 'get', 'watch'])
  assert.deepEqual(second.watches, [{ cursors: { [id]: cursor(1) } }])
  second.feeds[0]!.snapshot()
  await flush()
  assert.deepEqual(second.reads, [after(1)])
  old.reject(new BackendError('oa:error.offline'))
  await flush()
  assert.equal(model.getSnapshot().composer.text, 'keep')
  assert.equal(model.getSnapshot().session.connection, 'oa:ready')
  assert.deepEqual(rows(model.getSnapshot()).map(r => r.item), [prompt('p'), answer('recovered')])
  await model.dispose()
  await model.dispose()
  assert.equal(second.feeds[0]!.releases, 1)
  assert.equal(second.sends.length, 0)
})

test('foreign or early pushes terminate the observation but invalid history pages leave it connected', async () => {
  for (const scenario of ['before', 'foreign', 'error', 'missing-end']) {
    const f = fixture({ [methods.fetch]: async () => page([], {
      error: scenario === 'error' ? 'private' : null, hasNewer: scenario === 'missing-end',
    }) })
    const model = createChatModel({ target })
    await model.connect(f.api)
    const feed = f.feeds[0]!
    if (scenario !== 'before') feed.snapshot()
    if (scenario === 'foreign') feed.agentId = 'foreign'
    feed.live(1, answer('private'))
    await flush()
    const { session, timeline } = model.getSnapshot()
    const invalidPush = scenario === 'before' || scenario === 'foreign'
    assert.equal(session.connection, invalidPush ? 'oa:offline' : 'oa:ready')
    assert.equal(feed.releases, invalidPush ? 1 : 0)
    if (invalidPush) assert.equal(session.error?.code, scenario === 'before' ? 'oa:error.invalid' : 'oa:error.forbidden')
    else assert.equal(session.error, null)
    if (scenario === 'error') assert.equal(timeline.error?.message, 'private')
    else assert.doesNotMatch(JSON.stringify(model.getSnapshot()), /private/)
    if (scenario === 'missing-end') assert.equal(timeline.error?.code, 'oa:error.invalid')
    await model.dispose()
    assert.equal(feed.releases, 1)
  }
})

test('unrecognized items retain all fields and their position in live data', async () => {
  const { feed, state } = await opened()
  feed.live(1, prompt('p'))
  feed.live(2, JSON.parse('{"type":"future_action","payload":"private"}'))
  feed.live(3, answer('answer'))
  await flush()
  const future = { type: 'future_action', payload: 'private' }
  const message = state().timeline.live[1]!
  assert.equal(message.type, 'agent_stream')
  assert.deepEqual(message.payload.event, { type: 'timeline', item: future, provider: 'codex', turnId: 't' })
  assert.deepEqual(rows(state()).map(r => r.item), [prompt('p'), future, answer('answer')])
  assert.deepEqual(state().timeline.cursor, cursor(3))
})

test('replacement invalidates an older history answer even if it resolves after the new tail', async () => {
  const original = Promise.withResolvers<Page>()
  let calls = 0
  const { feed, state } = await opened({ [methods.fetch]: async () => {
    if (++calls === 1) return original.promise
    return page([entry(1, prompt('valid'))])
  } })
  feed.push({ kind: 'update', value: { type: 'agent.timeline.replacement', payload: { agentId: id, epoch: 'one' } } })
  await flush()
  original.resolve(page([entry(1, prompt('discard'))]))
  await flush()
  assert.deepEqual(rows(state()).map(r => r.item), [prompt('valid')])
})

test('a gap that cannot advance ends in a bounded failure and retains the last confirmed cursor', async (t) => {
  let calls = 0
  const { feed, state, model } = await opened({ [methods.fetch]: async () => {
    calls++
    return page([], { direction: calls === 1 ? 'tail' : 'after' })
  } })
  t.after(model.dispose)
  feed.live(3, answer('late'))
  await flush()
  assert.equal(calls, 3)
  assert.equal(state().timeline.error?.code, 'oa:error.unavailable')
  assert.deepEqual(state().timeline.cursor, cursor(0))
  assert.deepEqual(rows(state()), [])
})

test('an initial tail conflicting with buffered live data is rechecked before any stale publication', async () => {
  const first = Promise.withResolvers<Page>()
  const second = Promise.withResolvers<Page>()
  const reads: FetchOptions[] = []
  const { feed, state, model } = await opened({ [methods.fetch]: async (_id, options) => {
    reads.push(options!)
    return reads.length === 1 ? first.promise : second.promise
  } })
  const epochs: string[] = []
  model.subscribe(() => { if (state().timeline.cursor) epochs.push(state().timeline.cursor!.epoch) })
  feed.live(1, answer('a'), 'two')
  await flush()
  first.resolve(page([entry(1, answer('old'))]))
  await flush()
  assert.deepEqual(reads, [tail, tail])
  assert.equal(state().timeline.syncing, true)
  assert.equal(state().timeline.cursor, null)
  feed.live(2, answer('b'), 'two')
  await flush()
  second.resolve(page([], { epoch: 'two' }))
  await flush()
  assert.deepEqual(epochs, ['two'])
  assert.deepEqual(state().timeline.cursor, { epoch: 'two', seq: 2 })
  assert.deepEqual(rows(state()).map(r => r.item), [answer('ab')])
  assert.equal(state().timeline.syncing, false)
})

test('a persistent epoch conflict stops after one fresh read without accepting the conflicting tail', async (t) => {
  const first = Promise.withResolvers<Page>()
  let calls = 0
  const { feed, state, model } = await opened({ [methods.fetch]: async () => {
    if (++calls === 1) return first.promise
    if (calls > 2) throw new BackendError('oa:error.internal')
    return page([entry(1, answer('still old'))])
  } })
  t.after(model.dispose)
  feed.live(1, answer('new'), 'two')
  await flush()
  first.resolve(page([entry(1, answer('old'))]))
  await flush()
  assert.equal(calls, 2)
  assert.equal(state().timeline.cursor, null)
  assert.deepEqual(rows(state()), [])
  assert.equal(state().timeline.syncing, false)
  assert.equal(state().timeline.error?.code, 'oa:error.unavailable')
  assert.equal(feed.releases, 0)
})

test('an invalid after cursor and an unchanged tail cannot loop while recovering buffered rows', async (t) => {
  const reads: FetchOptions[] = []
  const { state, feed, model } = await opened({ [methods.fetch]: async (_id, options) => {
    reads.push(options!)
    if (reads.length > 4) throw new BackendError('oa:error.internal')
    if (options!.direction === 'after') return page([], { direction: 'after', staleCursor: true })
    return page([entry(1, prompt('one'))])
  } })
  t.after(model.dispose)
  feed.live(3, answer('gap'))
  await flush()
  assert.deepEqual(reads, [tail, after(1), tail, after(1)])
  assert.equal(state().timeline.error?.code, 'oa:error.unavailable')
  assert.deepEqual(rows(state()).map(r => r.item), [prompt('one')])
  assert.equal(state().timeline.syncing, false)
})

test('an older page, a live fragment and a later catch-up keep their native identities and order', async (t) => {
  const first = page([entry(5, answer('乙'))], { hasOlder: true })
  const older = page([entry(4, answer('甲'))], { direction: 'before' })
  const later = page([entry(7, answer('丁'))], { direction: 'after' })
  const calls: FetchOptions[] = []
  const { model, state, feed } = await opened({ [methods.fetch]: async (_, options) => {
    calls.push(options!)
    return options?.direction === 'before' ? older : options?.direction === 'after' ? later : first
  } })
  t.after(model.dispose)
  await model.commands.timeline.loadOlder()
  feed.live(6, answer('丙'))
  await flush()
  const fragment = state().timeline.live[0]!
  feed.live(8, answer('戊'))
  await flush()
  assert.deepEqual(calls, [tail, { ...tail, direction: 'before', cursor: cursor(5) }, after(6)])
  assert.deepEqual(state().timeline.pages, [older, first, later])
  assert.equal(state().timeline.pages[0], older)
  assert.equal(state().timeline.pages[1], first)
  assert.equal(state().timeline.pages[2], later)
  assert.equal(state().timeline.live[0], fragment)
  assert.deepEqual(rows(state()).map(row => row.item), [answer('甲乙丙丁戊')])
})

test('a late short page cannot replace a longer current projection or its native metrics', async (t) => {
  const pending = Promise.withResolvers<Page>()
  const long = page([entry(1, answer('甲乙'), 2)])
  const { model, feed, state } = await opened({ [methods.fetch]: async (_, options) =>
    options?.direction === 'after' ? pending.promise : long })
  t.after(model.dispose)
  feed.snapshot()
  await flush()
  feed.live(3, answer('丙'))
  await flush()
  assert.deepEqual(state().timeline.cursor, cursor(3))
  pending.resolve(page([entry(1, answer('甲'))], { direction: 'after' }))
  await flush()
  assert.deepEqual(state().timeline.pages, [long])
  assert.deepEqual(rows(state()).map(row => row.item), [answer('甲乙丙')])
  assert.equal(state().session.error, null)
  assert.equal(state().timeline.syncing, false)
})

test('a rewind is a sequenced live item and earlier pushes never reactivate retired anchors', async (t) => {
  const first = page([entry(1, prompt('original'))])
  const { model, feed, state } = await opened({ [methods.fetch]: async () => first })
  t.after(model.dispose)
  feed.live(2, answer('old'))
  await flush()
  assert.equal(rows(state()).length, 2)
  const rewind = { type: 'agent.timeline.rewind', payload: { agentId: id, epoch: 'one', seq: 3, retireFromSeq: 1 } } as const
  feed.push({ kind: 'update', value: rewind })
  await flush()
  assert.deepEqual(rows(state()), [])
  const retired = state().timeline
  assert.equal(retired.pages[0], first)
  assert.equal(retired.live[1], rewind)
  assert.deepEqual(retired.cursor, cursor(3))
  feed.live(1, prompt('original'))
  feed.live(2, answer('old'))
  await flush()
  assert.equal(state().timeline, retired)
  feed.live(4, prompt('replacement'))
  await flush()
  assert.deepEqual(rows(state()).map(row => row.item), [prompt('replacement')])
  assert.deepEqual(rows(state()), rows({ ...state(), timeline: { ...state().timeline, pages: [first] } }))
})

test('a new epoch starts at one and discards a late page and old pushes even with position one', async (t) => {
  const pending = Promise.withResolvers<Page>()
  const { model, feed, state } = await opened({ [methods.fetch]: async (_, options) =>
    options?.direction === 'after' ? pending.promise : page([entry(1, prompt('old'))]) })
  t.after(model.dispose)
  feed.live(2, answer('old'))
  feed.live(4, answer('old'))
  await flush()
  feed.live(1, prompt('new'), 'two')
  await flush()
  const current = state().timeline
  assert.deepEqual(current.pages, [])
  assert.deepEqual(current.live.map(item => item.payload.epoch), ['two'])
  assert.deepEqual(current.cursor, { epoch: 'two', seq: 1 })
  pending.resolve(page([entry(3, answer('late'))], { direction: 'after' }))
  feed.live(3, answer('late'))
  feed.live(1, prompt('late'))
  await flush()
  assert.equal(state().timeline, current)
  assert.deepEqual(rows(state()).map(row => row.item), [prompt('new')])
})

test('a before page predating a rewind is read again; a nonadjacent answer is discarded', async (t) => {
  const first = page([entry(5, answer('old'))], { hasOlder: true })
  const pending = Promise.withResolvers<Page>()
  const older = page([entry(4, prompt('kept'))], { direction: 'before', hasOlder: true,
    window: { minSeq: 1, maxSeq: 6, nextSeq: 7 } })
  let count = 0
  const { model, feed, state } = await opened({ [methods.fetch]: async () => {
    switch (++count) {
      case 1: return first
      case 2: return pending.promise
      case 3: return older
      default: return page([entry(2, answer('gap'))], { direction: 'before', window: older.window })
    }
  } })
  t.after(model.dispose)
  const loading = model.commands.timeline.loadOlder()
  feed.push({ kind: 'update', value: { type: 'agent.timeline.rewind', payload: { agentId: id, epoch: 'one', seq: 6, retireFromSeq: 5 } } })
  await flush()
  pending.resolve(page([entry(4, prompt('retired'))], { direction: 'before' }))
  await loading
  assert.equal(count, 3)
  assert.deepEqual(state().timeline.pages, [older, first])
  await model.commands.timeline.loadOlder()
  assert.equal(count, 4)
  assert.deepEqual(state().timeline.pages, [older, first])
  assert.deepEqual(rows(state()).map(row => row.item), [prompt('kept')])
  assert.equal(state().timeline.older.loading, false)
})

test('a current resume accepts the native agent without a read and a later gap fetches from the retained cursor', async (t) => {
  const reads: FetchOptions[] = []
  const { state, feed, model } = await opened({ [methods.fetch]: async (_, options) => {
    reads.push(options!)
    if (options?.direction === 'after') return page([entry(2, answer('b'))], { direction: 'after' })
    return page()
  } })
  t.after(model.dispose)
  feed.live(1, prompt('a'))
  await flush()
  const snapshot = { ...agent, title: 'updated' }
  feed.push({ kind: 'snapshot', value: { requestId: 'r', subscriptionId: 's', agentIds: [id],
    timelines: { [id]: 'current' }, agents: { [id]: snapshot } } })
  await flush()
  assert.deepEqual(reads, [tail])
  assert.equal(state().session.agent, snapshot)
  assert.deepEqual(state().timeline.cursor, cursor(1))
  feed.live(3, answer('c'))
  feed.live(2, answer('b'))
  await flush()
  assert.deepEqual(reads, [tail, after(1)])
  assert.deepEqual(rows(state()).map(row => row.item), [prompt('a'), answer('bc')])
})

test('five hundred reverse-ordered events before the first page arrive without a count limit', async (t) => {
  const held = Promise.withResolvers<Page>()
  const { state, model, feed } = await opened({ [methods.fetch]: () => held.promise })
  t.after(model.dispose)
  for (let seq = 500; seq > 0; seq--) feed.live(seq, answer(String(seq) + ' '))
  await flush()
  held.resolve(page())
  await flush()
  assert.equal(state().timeline.live.length, 500)
  assert.deepEqual(state().timeline.cursor, cursor(500))
  assert.deepEqual(rows(state()).map(row => row.item), [answer(Array.from({ length: 500 }, (_, i) => (i + 1) + ' ').join(''))])
})

test('catch-up failure only retries history while a send and a plan are in flight', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const receipt = Promise.withResolvers<AgentMessageReceipt>()
  const failure = { name: 'HistoryError', message: '原始错误', code: 'BUSY', information: { transient: true } }
  let reads = 0
  const sent: string[] = []
  const { feed, state, model, feeds } = await opened({
    [methods.send]: async (_, text) => { sent.push(text); return receipt.promise },
    [methods.fetch]: async () => {
      if (++reads === 1) return page([entry(1, prompt('start'))])
      if (reads === 2) throw failure
      return page([entry(2, answer('甲'))], { direction: 'after' })
    },
  })
  t.after(model.dispose)
  const plan = { id: 'p', kind: 'plan', provider: 'codex', name: 'Plan' } as const
  feed.event({ type: 'permission_requested', provider: 'codex', request: plan })
  await flush()
  model.commands.composer.setText('only once')
  const sending = model.commands.composer.send()
  const before = state()
  feed.live(3, answer('乙'))
  await flush()
  assert.equal(state().session, before.session)
  assert.equal(state().session.connection, 'oa:ready')
  assert.equal(state().composer, before.composer)
  assert.equal(state().composer.sending, true)
  assert.equal(state().composer.text, '')
  assert.equal(state().requests, before.requests)
  assert.deepEqual(state().timeline.error, failure)
  assert.equal(feed.releases, 0)
  const response = { messageId: 'sent' }
  receipt.resolve(response)
  await sending
  assert.equal(state().composer.receipt, response)
  model.commands.composer.setText('second')
  await model.commands.composer.send()
  assert.deepEqual(sent, ['only once', 'second'])
  assert.equal(reads, 2)
  t.mock.timers.tick(1500)
  await flush()
  assert.equal(reads, 3)
  assert.equal(feeds.length, 1)
  assert.equal(state().timeline.error, null)
  assert.deepEqual(rows(state()).map(row => row.item), [prompt('start'), answer('甲乙')])
})

for (const reply of ['empty', 'advance', 'reset'] as const) {
  test('a foreign jump during an after read catches up serially after ' + reply, async (t) => {
    const held = Promise.withResolvers<Page>()
    const reset = page([entry(1, prompt('new')), entry(2, answer('abc'), 4)], { epoch: 'two', direction: 'after', reset: true })
    const reads: FetchOptions[] = []
    let inFlight = 0
    let peak = 0
    const { model, state, feed, sends } = await opened({ [methods.fetch]: async (_, options) => {
      reads.push(options!)
      peak = Math.max(peak, ++inFlight)
      try {
        if (reads.length === 1) return page([entry(1, answer('old'), 2)])
        if (reads.length === 2) return await held.promise
        return reset
      } finally { inFlight-- }
    } })
    t.after(model.dispose)
    feed.snapshot()
    await flush()
    feed.live(4, answer('c'), 'two')
    await flush()
    assert.deepEqual(reads, [tail, after(2)])
    assert.equal(state().timeline.syncing, true)
    model.commands.composer.setText('during catch-up')
    await model.commands.composer.send()
    assert.equal(sends.length, 1)
    assert.equal(sends[0]?.[1], 'during catch-up')
    held.resolve(reply === 'reset' ? reset : page(reply === 'advance' ? [entry(3, answer('old'))] : [], { direction: 'after' }))
    await flush()
    assert.equal(peak, 1)
    assert.deepEqual(reads, reply === 'reset' ? [tail, after(2)] : [tail, after(2), after(reply === 'advance' ? 3 : 2)])
    assert.deepEqual(state().timeline.pages, [reset])
    assert.deepEqual(state().timeline.live, [])
    assert.deepEqual(state().timeline.cursor, { epoch: 'two', seq: 4 })
    assert.equal(state().timeline.syncing, false)
    assert.deepEqual(rows(state()).map(row => row.item), [prompt('new'), answer('abc')])
  })
}

test('two hundred live fragments cannot bypass the retry delay after history fails', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let reads = 0
  const { model, feed, state } = await opened({ [methods.fetch]: async () => {
    if (++reads === 1) return page()
    throw new Error('unavailable')
  } })
  t.after(model.dispose)
  for (let seq = 2; seq <= 201; seq++) {
    feed.live(seq, answer('fragment'))
    await flush()
  }
  assert.equal(reads, 2)
  assert.equal(state().timeline.error?.message, 'unavailable')
  t.mock.timers.tick(1500)
  await flush()
  assert.equal(reads, 3)
})

for (const [seen, resetEnd] of [[[4], 2], [[4, 5], 4], [[5, 4], 4], [[4], 4], [[4], 5]] as const) {
  test(`a reset through ${resetEnd} observes the highest incoming position in ${seen.join(',')}`, async (t) => {
    const held = Promise.withResolvers<Page>()
    const reads: FetchOptions[] = []
    const last = Math.max(...seen, resetEnd)
    const reset = page([entry(1, answer('first'), resetEnd)], { epoch: 'two', direction: 'after', reset: true })
    const more = page([entry(resetEnd + 1, answer('last'), last)], { epoch: 'two', direction: 'after' })
    const { model, state, feed } = await opened({ [methods.fetch]: async (_, options) => {
      reads.push(options!)
      if (reads.length === 1) return page([entry(1, answer('old'), 2)])
      if (reads.length === 2) return held.promise
      assert.equal(reads.length, 3)
      return more
    } })
    t.after(model.dispose)
    feed.snapshot()
    await flush()
    for (const seq of seen) feed.live(seq, answer('push'), 'two')
    await flush()
    assert.deepEqual(reads, [tail, after(2)])
    held.resolve(reset)
    await flush()
    const remaining = resetEnd < last
    const expected = { ...after(resetEnd), cursor: { epoch: 'two', seq: resetEnd } }
    assert.deepEqual(reads, remaining ? [tail, after(2), expected] : [tail, after(2)])
    assert.deepEqual(state().timeline.pages, remaining ? [reset, more] : [reset])
    assert.deepEqual(state().timeline.cursor, { epoch: 'two', seq: last })
    assert.equal(state().timeline.syncing, false)
    assert.equal(state().timeline.error, null)
    assert.deepEqual(rows(state()).map(row => row.item), [answer(remaining ? 'firstlast' : 'first')])
  })
}

test('the end of every turn is kept by its number, the first told counts, and a late one does not stop the turn that runs', async () => {
  const { state, feed } = await opened()
  const begin = (turnId: string) => feed.event({ type: 'turn_started', provider: 'codex', turnId })
  begin('a')
  feed.event({ type: 'turn_canceled', provider: 'codex', turnId: 'a', reason: 'stop' })
  begin('c')
  feed.event({ type: 'turn_failed', provider: 'codex', turnId: 'b', error: 'late' })
  feed.event({ type: 'turn_completed', provider: 'codex', turnId: 'a' })
  await flush()
  const { ended, running, turnId } = state().timeline
  assert.deepEqual(Object.entries(ended).map(([id, { type }]) => [id, type]), [['a', 'turn_canceled'], ['b', 'turn_failed']])
  assert.deepEqual([running, turnId], [true, 'c'])
})
