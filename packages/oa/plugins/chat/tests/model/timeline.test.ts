/** Source coverage, observation ordering and late completion tests. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { BackendError, methods } from '@openatelier/contracts-backend'
import type { FetchAgentTimelinePayload as Page, FetchOptions, ToolCallTimelineItem } from '@openatelier/contracts-backend'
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
    f.reads.push(options)
    return read.promise
  } })
  const model = createChatModel({ target })
  await model.connect(f.backend)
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
  assert.equal(model.getSnapshot().cursor, null)
  read.resolve(page([entry(1, prompt('p')), entry(2, answer('ab'), 3)], { agent: { ...agent, status: 'running' } }))
  await flush()
  const state = model.getSnapshot()
  assert.deepEqual(state.rows.map(r => r.item), [prompt('p'), answer('abc')])
  assert.deepEqual(state.cursor, cursor(4))
  assert.equal(state.turn?.type, 'turn_failed')
  assert.equal(state.running, false)
  assert.equal(state.syncing, false)
  const [first, reply] = state.rows
  feed.live(5, answer('d'))
  await flush()
  assert.equal(model.getSnapshot().rows[0], first)
  assert.equal(model.getSnapshot().rows[1]?.id, reply?.id)
  assert.deepEqual(reply?.item, answer('abc'))
  assert.deepEqual(model.getSnapshot().rows[1]?.item, answer('abcd'))
})

test('a projected tool can cover a later sequence without consuming an intervening prompt or jumping the cursor', async () => {
  const projected = entry(1, tool('completed'), 4)
  projected.sourceSeqRanges = [{ startSeq: 1, endSeq: 1 }, { startSeq: 4, endSeq: 4 }]
  const { state, feed } = await opened({
    [methods.fetch]: async () => page([projected], { endCursor: cursor(1) }),
  })
  assert.deepEqual(state().cursor, cursor(1))
  feed.live(2, prompt('p'))
  feed.live(3, answer('a'))
  feed.live(4, tool('completed'))
  await flush()
  assert.deepEqual(state().cursor, cursor(4))
  assert.deepEqual(state().rows.map(r => r.item), [tool('completed'), prompt('p'), answer('a')])
})

test('the same tool keeps one anchor within its turn, while a reused call id in another turn is separate', async () => {
  const { feed, state } = await opened()
  feed.live(1, tool('running'))
  feed.live(2, answer('progress'))
  await flush()
  const first = state().rows[0]!
  feed.live(3, tool('completed'))
  feed.event({ type: 'timeline', item: tool('running'), provider: 'codex', turnId: 'next' }, 4)
  await flush()
  assert.deepEqual(state().rows.map(r => r.item), [tool('completed'), answer('progress'), tool('running')])
  assert.equal(state().rows[0]?.id, first.id)
  assert.deepEqual(first.item, tool('running'))
  assert.deepEqual(state().rows[0]?.sourceSeqRanges, [{ startSeq: 1, endSeq: 1 }, { startSeq: 3, endSeq: 3 }])
})

test('a gap waits for contiguous pages, holds reordered fragments and does not infer completion', async () => {
  const reads: FetchOptions[] = []
  const next = Promise.withResolvers<Page>()
  const { state, feed } = await opened({ [methods.fetch]: async (_agentId, options) => {
    reads.push(options)
    if (reads.length === 1) return page([entry(1, prompt('p'))])
    if (reads.length === 2) return next.promise
    return page([entry(4, answer('c'))], { direction: 'after' })
  } })
  feed.event({ type: 'turn_started', turnId: 't', provider: 'codex' })
  feed.live(6, answer('e'))
  feed.live(5, answer('d'))
  await flush()
  assert.deepEqual(reads, [tail, after(1)])
  assert.deepEqual(state().cursor, cursor(1))
  next.resolve(page([entry(2, answer('ab'), 3)], { direction: 'after', hasNewer: true }))
  await flush()
  assert.deepEqual(reads, [tail, after(1), after(3)])
  assert.deepEqual(state().cursor, cursor(6))
  assert.deepEqual(state().rows.at(-1)?.item, answer('abcde'))
  assert.equal(state().running, true)
})

test('same-position replacement, rewind, epoch change and stale cursor each read a fresh effective tail', async () => {
  const reads: FetchOptions[] = []
  const pages = [
    page([entry(1, answer('old'))]), page([entry(1, answer('new'))]),
    page([], { endCursor: cursor(2), window: { minSeq: 1, maxSeq: 2, nextSeq: 3 } }),
    page([], { direction: 'after', staleCursor: true, reset: true }),
    page([entry(1, prompt('fresh'))], { epoch: 'two' }),
    page([entry(1, prompt('other'))], { epoch: 'three' }),
  ]
  const { state, feed } = await opened({ [methods.fetch]: async (_agentId, options) => {
    reads.push(options)
    return pages.shift()!
  } })
  feed.push({ kind: 'oa:update', value: { type: 'agent.timeline.replacement', payload: { agentId: id, epoch: 'one' } } })
  await flush()
  assert.deepEqual(state().rows[0]?.item, answer('new'))
  const rewind = { agentId: id, epoch: 'one', seq: 2, retireFromSeq: 1 }
  feed.push({ kind: 'oa:update', value: { type: 'agent.timeline.rewind', payload: rewind } })
  await flush()
  assert.deepEqual(state().rows, [])
  feed.push({ kind: 'oa:update', value: { type: 'agent.timeline.rewind', payload: rewind } })
  feed.snapshot()
  await flush()
  assert.deepEqual(state().rows[0]?.item, prompt('fresh'))
  feed.live(2, answer('more'), 'three')
  await flush()
  assert.deepEqual(state().rows.map(r => r.item), [prompt('other'), answer('more')])
  assert.deepEqual(reads, [tail, tail, tail, after(2), tail, tail])
  assert.deepEqual(state().cursor, { epoch: 'three', seq: 2 })
})

test('reconnect checks identity, resumes from the last cursor and ignores superseded reads and errors', async () => {
  const old = Promise.withResolvers<Page>()
  const f = fixture({ [methods.fetch]: async (_agentId, options) => {
    if (options.direction === 'after') return old.promise
    return page([entry(1, prompt('p'))])
  } })
  const model = createChatModel({ target })
  const ended = new AbortController()
  await model.connect(f.backend, ended.signal)
  const feed = f.feeds[0]!
  feed.snapshot({ ...agent, status: 'running' })
  await flush()
  feed.live(3, answer('lost'))
  await flush()
  model.setDraft('keep')
  ended.abort()
  assert.equal(model.getSnapshot().connection, 'oa:offline')
  assert.equal(model.getSnapshot().running, true)
  assert.equal(model.getSnapshot().rows.length, 1)
  assert.equal(feed.releases, 1)
  const second = fixture({ [methods.fetch]: async (_agentId, options) => {
    second.reads.push(options)
    return page([entry(2, answer('recovered'), 3)], { direction: 'after' })
  } })
  await model.connect(second.backend)
  assert.deepEqual(second.calls, ['bootstrap', 'get', 'watch'])
  assert.deepEqual(second.watches, [{ cursors: { [id]: cursor(1) } }])
  second.feeds[0]!.snapshot()
  await flush()
  assert.deepEqual(second.reads, [after(1)])
  old.reject(new BackendError('oa:error.offline'))
  await flush()
  assert.equal(model.getSnapshot().draft, 'keep')
  assert.equal(model.getSnapshot().connection, 'oa:ready')
  assert.deepEqual(model.getSnapshot().rows.map(r => r.item), [prompt('p'), answer('recovered')])
  await model.dispose()
  await model.dispose()
  assert.equal(second.feeds[0]!.releases, 1)
  assert.equal(second.sends.length, 0)
})

test('foreign data, updates before acknowledgement and invalid pages terminate observation without leaking content', async () => {
  for (const scenario of ['before', 'foreign', 'error', 'missing-end']) {
    const f = fixture({ [methods.fetch]: async () => page([], {
      error: scenario === 'error' ? 'private' : null, hasNewer: scenario === 'missing-end',
    }) })
    const model = createChatModel({ target })
    await model.connect(f.backend)
    const feed = f.feeds[0]!
    if (scenario !== 'before') feed.snapshot()
    if (scenario === 'foreign') feed.agentId = 'foreign'
    feed.live(1, answer('private'))
    await flush()
    assert.equal(model.getSnapshot().connection, 'oa:offline')
    assert.ok(model.getSnapshot().error)
    assert.doesNotMatch(JSON.stringify(model.getSnapshot()), /private/)
    assert.equal(feed.releases, 1)
  }
})

test('unsupported items expose only their type without hiding known rows or losing source coverage', async () => {
  const { feed, state } = await opened()
  feed.live(1, prompt('p'))
  feed.live(2, JSON.parse('{"type":"future_action","payload":"private"}'))
  feed.live(3, answer('answer'))
  await flush()
  assert.equal(state().unsupported, 'future_action')
  assert.doesNotMatch(JSON.stringify(state()), /private/)
  assert.deepEqual(state().rows.map(r => r.item), [prompt('p'), answer('answer')])
  assert.deepEqual(state().cursor, cursor(3))
})

test('replacement invalidates an older history answer even if it resolves after the new tail', async () => {
  const original = Promise.withResolvers<Page>()
  let calls = 0
  const { feed, state } = await opened({ [methods.fetch]: async () => {
    if (++calls === 1) return original.promise
    return page([entry(1, prompt('valid'))])
  } })
  feed.push({ kind: 'oa:update', value: { type: 'agent.timeline.replacement', payload: { agentId: id, epoch: 'one' } } })
  await flush()
  original.resolve(page([entry(1, prompt('discard'))]))
  await flush()
  assert.deepEqual(state().rows.map(r => r.item), [prompt('valid')])
})

test('a gap that cannot advance ends in a bounded failure and retains the last confirmed cursor', async () => {
  let calls = 0
  const { feed, state } = await opened({ [methods.fetch]: async () => {
    calls++
    return page([], { direction: calls === 1 ? 'tail' : 'after' })
  } })
  feed.live(3, answer('late'))
  await flush()
  assert.equal(calls, 3)
  assert.equal(state().error?.code, 'oa:error.unavailable')
  assert.deepEqual(state().cursor, cursor(0))
  assert.deepEqual(state().rows, [])
})

test('an initial tail conflicting with buffered live data is rechecked before any stale publication', async () => {
  const first = Promise.withResolvers<Page>()
  const second = Promise.withResolvers<Page>()
  const reads: FetchOptions[] = []
  const { feed, state, model } = await opened({ [methods.fetch]: async (_id, options) => {
    reads.push(options)
    return reads.length === 1 ? first.promise : second.promise
  } })
  const epochs: string[] = []
  model.subscribe(() => { if (state().cursor) epochs.push(state().cursor!.epoch) })
  feed.live(1, answer('a'), 'two')
  await flush()
  first.resolve(page([entry(1, answer('old'))]))
  await flush()
  assert.deepEqual(reads, [tail, tail])
  assert.equal(state().syncing, true)
  assert.equal(state().cursor, null)
  feed.live(2, answer('b'), 'two')
  await flush()
  second.resolve(page([], { epoch: 'two' }))
  await flush()
  assert.deepEqual(epochs, ['two'])
  assert.deepEqual(state().cursor, { epoch: 'two', seq: 2 })
  assert.deepEqual(state().rows.map(r => r.item), [answer('ab')])
  assert.equal(state().syncing, false)
})

test('a persistent epoch conflict stops after one fresh read without accepting the conflicting tail', async () => {
  const first = Promise.withResolvers<Page>()
  let calls = 0
  const { feed, state } = await opened({ [methods.fetch]: async () => {
    if (++calls === 1) return first.promise
    if (calls > 2) throw new BackendError('oa:error.internal')
    return page([entry(1, answer('still old'))])
  } })
  feed.live(1, answer('new'), 'two')
  await flush()
  first.resolve(page([entry(1, answer('old'))]))
  await flush()
  assert.equal(calls, 2)
  assert.equal(state().cursor, null)
  assert.deepEqual(state().rows, [])
  assert.equal(state().syncing, false)
  assert.equal(state().error?.code, 'oa:error.unavailable')
  assert.equal(feed.releases, 1)
})

test('an invalid after cursor and an unchanged tail cannot loop while recovering buffered rows', async () => {
  const reads: FetchOptions[] = []
  const { state, feed } = await opened({ [methods.fetch]: async (_id, options) => {
    reads.push(options)
    if (reads.length > 4) throw new BackendError('oa:error.internal')
    if (options.direction === 'after') return page([], { direction: 'after', staleCursor: true })
    return page([entry(1, prompt('one'))])
  } })
  feed.live(3, answer('gap'))
  await flush()
  assert.deepEqual(reads, [tail, after(1), tail, after(1)])
  assert.equal(state().error?.code, 'oa:error.unavailable')
  assert.deepEqual(state().rows.map(r => r.item), [prompt('one')])
  assert.equal(state().syncing, false)
})
