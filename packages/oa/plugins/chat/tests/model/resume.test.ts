import assert from 'node:assert/strict'
import test from 'node:test'
import { methods, type FetchAgentTimelinePayload as Page } from '@openatelier/contracts-backend'
import { agent, answer, entry, fixture, flush, id, opened, page, prompt, rows, type FetchOptions } from './fixtures.ts'

const tail = { direction: 'tail', limit: 40, wholeTurns: true, projection: 'projected' }
const after = (seq: number) => ({ ...tail, direction: 'after', cursor: { epoch: 'one', seq } })
const first = page([entry(1, prompt('start')), entry(2, answer('A'))])

for (const [scenario, response, expected] of [
  ['same', page([entry(2, answer('stale'))]), [first]],
  ['adjacent', page([entry(3, answer('B'))]), [first, 'tail']],
  ['overlapping', page([entry(2, answer('AB'), 3)]), [first, 'tail']],
  ['gap', page([entry(4, answer('D'))]), ['tail']],
  ['shorter', page([entry(1, prompt('new'))]), ['tail']],
  ['reset', page([entry(2, answer('reset'))], { reset: true }), ['tail']],
  ['another generation', page([entry(1, prompt('new'))], { epoch: 'two' }), ['tail']],
] as const) {
  test(`recovering a stale cursor compares the ${scenario} tail to the confirmed end`, async (t) => {
    const reads: FetchOptions[] = []
    const held = Promise.withResolvers<Page>()
    const { feed, state, model } = await opened({ [methods.fetch]: async (_, options) => {
      reads.push(options!)
      if (reads.length === 1) return first
      if (reads.length === 2) return page([], { direction: 'after', staleCursor: true })
      return held.promise
    } })
    t.after(model.dispose)
    feed.snapshot(agent)
    await flush()
    assert.deepEqual(reads, [tail, after(2), tail])
    assert.deepEqual(state().timeline.cursor, first.endCursor)
    held.resolve(response)
    await flush()
    assert.deepEqual(state().timeline.pages, expected.map(item => item === 'tail' ? response : item))
    assert.deepEqual(state().timeline.cursor, response.endCursor)
    assert.equal(state().timeline.syncing, false)
    if (scenario === 'adjacent' || scenario === 'overlapping') {
      assert.deepEqual(rows(state()).map(row => row.item), [prompt('start'), answer('AB')])
    }
  })
}

test('a current snapshot on the same stream does not lose a gap or start a parallel read', async (t) => {
  const held = Promise.withResolvers<Page>()
  const reads: FetchOptions[] = []
  const { feed, state, model } = await opened({ [methods.fetch]: async (_, options) => {
    reads.push(options!)
    return reads.length === 1 ? first : held.promise
  } })
  t.after(model.dispose)
  feed.live(4, answer('C'))
  const next = { ...agent, title: 'live title' }
  feed.push({ kind: 'snapshot', value: { requestId: 'r', subscriptionId: 's', agentIds: [id],
    timelines: { [id]: 'current' }, agents: { [id]: next } } })
  await flush()
  assert.equal(state().session.agent, next)
  assert.equal(state().timeline.syncing, true)
  assert.deepEqual(reads, [tail, after(2)])
  held.resolve(page([entry(3, answer('B'))], { direction: 'after' }))
  await flush()
  assert.deepEqual(state().timeline.cursor, after(4).cursor)
  assert.deepEqual(rows(state()).map(row => row.item), [prompt('start'), answer('ABC')])
  assert.deepEqual(reads, [tail, after(2)])
})

test('what arrived while the subscription was away is read again, although an earlier read is still under way', async (t) => {
  const early = Promise.withResolvers<Page>()
  const late = Promise.withResolvers<Page>()
  const reads: FetchOptions[] = []
  const { feed, state, model } = await opened({ [methods.fetch]: async (_, options) => {
    reads.push(options!)
    return [first, early.promise, late.promise][reads.length - 1]!
  } })
  t.after(model.dispose)
  feed.live(4, answer('C'))
  // Position 5 was published while nobody listened.
  feed.push({ kind: 'snapshot', value: { requestId: 'r', subscriptionId: 's', agentIds: [id],
    timelines: { [id]: 'behind' }, agents: { [id]: agent } } })
  await flush()
  assert.deepEqual(reads, [tail, after(2), after(2)])
  early.resolve(page([entry(3, answer('B'))], { direction: 'after' }))
  await flush()
  assert.equal(state().timeline.syncing, true)
  late.resolve(page([entry(3, answer('B')), entry(4, answer('C')), entry(5, answer('D'))], { direction: 'after' }))
  await flush()
  assert.deepEqual(state().timeline.cursor, after(5).cursor)
  assert.equal(state().timeline.syncing, false)
  assert.deepEqual(rows(state()).map(row => row.item), [prompt('start'), answer('ABCD')])
  assert.equal(reads.length, 3)
})

test('reconnecting catches up five hundred positions while a second send and a missing push cross page boundaries', async (t) => {
  const { model, state } = await opened({ [methods.fetch]: async () => first })
  t.after(model.dispose)
  const held = Promise.withResolvers<Page>()
  const reads: FetchOptions[] = []
  const next = fixture({ [methods.fetch]: async (_, options) => {
    reads.push(options!)
    const from = options!.cursor!.seq + 1
    if (from === 3) return held.promise
    const last = Math.min(503, from + 39)
    return page(Array.from({ length: last - from + 1 }, (_, i) => entry(from + i, prompt(String(from + i)))),
      { direction: 'after', hasNewer: last < 502 })
  } })
  await model.connect(next.api)
  const feed = next.feeds[0]!
  feed.snapshot(agent)
  feed.live(504, answer('new'))
  await flush()
  assert.deepEqual(next.watches, [{ cursors: { [id]: first.endCursor } }])
  model.commands.composer.setText('while reading')
  await model.commands.composer.send()
  assert.equal(next.sends.length, 1)
  assert.equal(next.sends[0]![1], 'while reading')
  assert.equal(state().timeline.syncing, true)
  held.resolve(page(Array.from({ length: 40 }, (_, i) => entry(3 + i, prompt(String(3 + i)))),
    { direction: 'after', hasNewer: true }))
  await flush()
  assert.deepEqual(reads, Array.from({ length: 13 }, (_, i) => after(2 + i * 40)))
  assert.deepEqual(rows(state()).map(row => row.seqStart), Array.from({ length: 504 }, (_, i) => i + 1))
  assert.equal(state().timeline.syncing, false)
})

test('手动重试补页不重连、不重发，自动重试计时也被取消', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let attempts = 0
  const f = await opened({ [methods.fetch]: async () => {
    if (!attempts++) throw new Error('failed read')
    return first
  } })
  t.after(f.model.dispose)
  assert.equal(f.state().timeline.error?.message, 'failed read')
  const retry = f.model.commands.timeline.retry
  await Promise.all([retry(), retry()])
  await flush()
  t.mock.timers.tick(3000)
  await flush()
  assert.equal(attempts, 2)
  assert.deepEqual(f.state().timeline.pages, [first])
  assert.equal(f.state().timeline.error, null)
  assert.equal(f.feeds.length, 1)
  assert.equal(f.sends.length + f.creates.length, 0)
})

test('a tail that was read before a rewind is not shown, however late it arrives', async (t) => {
  const early = Promise.withResolvers<Page>()
  const reads: FetchOptions[] = []
  const kept = page([entry(1, prompt('kept'))], { window: { minSeq: 1, maxSeq: 3, nextSeq: 4 }, endCursor: { epoch: 'one', seq: 3 } })
  const { feed, state, model } = await opened({ [methods.fetch]: async (_, options) => {
    reads.push(options!)
    return reads.length === 1 ? early.promise : kept
  } })
  t.after(model.dispose)
  feed.push({ kind: 'update', value: { type: 'agent.timeline.rewind', payload: { agentId: id, epoch: 'one', seq: 3, retireFromSeq: 2 } } })
  await flush()
  early.resolve(page([entry(1, prompt('kept')), entry(2, answer('taken back'))]))
  await flush()
  assert.deepEqual(reads, [tail, tail])
  assert.deepEqual(state().timeline.pages, [kept])
  assert.deepEqual(state().timeline.cursor, after(3).cursor)
  assert.equal(state().timeline.syncing, false)
})

test('a page of a generation that was replaced does not bring it back', async (t) => {
  const reads: FetchOptions[] = []
  const { feed, state, model } = await opened({ [methods.fetch]: async (_, options) => {
    reads.push(options!)
    if (reads.length === 1) return first
    // An answer that was prepared before the replacement, although it was asked for afterwards.
    if (reads.length === 2) return page([entry(1, prompt('start')), entry(2, answer('old'))], { direction: 'after', reset: true })
    return page([entry(2, answer('new'))], { direction: 'after', epoch: 'two' })
  } })
  t.after(model.dispose)
  feed.live(1, prompt('again'), 'two')
  feed.live(3, answer(' end'), 'two')
  await flush()
  assert.deepEqual(state().timeline.cursor, { epoch: 'two', seq: 3 })
  assert.deepEqual(rows(state()).map(row => row.item), [prompt('again'), answer('new end')])
  assert.equal(reads.length, 3)
})

test('asking again and again after a failure reads once', async (t) => {
  const held = Promise.withResolvers<Page>()
  let reads = 0
  const { state, model } = await opened({ [methods.fetch]: async () => {
    if (++reads === 1) throw new Error('gone')
    return held.promise
  } })
  t.after(model.dispose)
  assert.ok(state().timeline.error)
  const { retry } = model.commands.timeline
  void retry()
  void retry()
  void retry()
  await flush()
  assert.equal(reads, 2)
  held.resolve(first)
  await flush()
  assert.deepEqual(state().timeline.pages, [first])
})
