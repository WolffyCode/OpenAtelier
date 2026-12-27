/** Network ownership outlives a DSH redraw, but never the session binding. */
import { createFakeBackend, timelinePage, timelineRow } from '@openatelier/backend-client/testing'
import { afterEach, expect, it, vi } from 'vitest'
import { TimelineFeed } from '../src/client/timeline-sync/feed.ts'

const prompt = { type: 'user_message', clientMessageId: 'first', text: 'go' } as const
const answer = { type: 'assistant_message', text: 'done' } as const
const id = 'agent-1'
const epoch = 'epoch-1'

function setup() {
  const fake = createFakeBackend()
  fake.answerWatch('timeline.watch', agentIds => ({ agentIds, subscriptionId: 'watch', requestId: 'watch' }))
  fake.answer('timeline.fetch', () => timelinePage([prompt]))
  const feed = new TimelineFeed(fake.backend.host(fake.hostId).timeline, id)
  feed.connection('online')
  return { fake, feed }
}

afterEach(() => { vi.useRealTimers() })

it('keeps the journal through a 30 second outage and a local redraw, and reopens a lost watch from the live cursor', async () => {
  vi.useFakeTimers()
  const { feed, fake } = setup()
  await feed.start()
  const watch = fake.watches('timeline.watch')[0]
  watch?.update(timelineRow(answer, 2))
  await vi.advanceTimersByTimeAsync(0)
  feed.redraw()
  feed.release()
  await feed.start()
  expect(fake.requests('timeline.fetch')).toHaveLength(1)
  fake.losePaseo()
  feed.connection('reconnecting')
  await vi.advanceTimersByTimeAsync(30_000)
  expect(feed.rows.map(row => row.item)).toEqual([prompt, answer])
  fake.answer('timeline.fetch', () => timelinePage([prompt], { direction: 'after', window: { minSeq: 3, maxSeq: 3, nextSeq: 4 } }))
  fake.restorePaseo()
  feed.connection('online')
  await vi.advanceTimersByTimeAsync(0)
  expect(fake.requests('timeline.fetch')[1]?.args[1]).toMatchObject({ direction: 'after', cursor: { epoch, seq: 2 } })
  expect(fake.watches('timeline.watch')).toHaveLength(1)
  fake.loseBackend()
  feed.connection('reconnecting')
  await vi.advanceTimersByTimeAsync(30_000)
  expect(fake.watches('timeline.watch')).toHaveLength(1)
  feed.connection('online')
  await vi.advanceTimersByTimeAsync(0)
  expect(fake.watches('timeline.watch')[1]?.args[1]).toEqual({ cursors: { [id]: { epoch, seq: 3 } } })
  expect(feed.rows).toHaveLength(3)
  feed.redraw()
  feed.dispose()
  expect(fake.watches('timeline.watch')[1]?.isOpen).toBe(false)
})

it('reports an initial failure immediately and stops a later gap after three spaced retries', async () => {
  vi.useFakeTimers()
  const { feed, fake } = setup()
  fake.answer('timeline.fetch', () => { throw new Error('first read failed') })
  await expect(feed.start()).rejects.toThrow('first read failed')
  feed.dispose()
  const next = setup()
  await next.feed.start()
  next.fake.answer('timeline.fetch', () => { throw new Error('read failed') })
  next.fake.watches('timeline.watch')[0]?.update(timelineRow(answer, 3))
  await vi.advanceTimersByTimeAsync(1999)
  expect(next.fake.requests('timeline.fetch')).toHaveLength(2)
  await vi.advanceTimersByTimeAsync(30_000)
  expect(next.fake.requests('timeline.fetch')).toHaveLength(5)
  expect(next.feed.status.getSnapshot().error).toMatchObject({ message: 'read failed' })
  next.fake.answer('timeline.fetch', () => timelinePage([prompt, answer], { direction: 'after', window: { minSeq: 2, maxSeq: 3, nextSeq: 4 } }))
  await next.feed.retry()
  expect(next.feed.rows).toHaveLength(3)
  expect(next.feed.status.getSnapshot().error).toBeUndefined()
  next.feed.release()
})

it('reads whole pages of 200 to a target only once for concurrent search and prompt navigation', async () => {
  const { feed, fake } = setup()
  fake.answer('timeline.fetch', (_, request) => {
    const seq = (request?.cursor?.seq ?? 4) - 1
    return timelinePage([prompt], { direction: request?.direction ?? 'tail', window: { minSeq: seq, maxSeq: seq, nextSeq: seq + 1 }, hasOlder: seq > 1 })
  })
  await feed.start()
  const { signal } = new AbortController()
  expect(await Promise.all([feed.readBack(1, signal), feed.readBack(2, signal)])).toEqual([true, true])
  expect(fake.requests('timeline.fetch').map(request => request.args[1])).toMatchObject([
    { direction: 'tail', limit: 40 }, { direction: 'before', limit: 200, cursor: { seq: 3 } }, { direction: 'before', limit: 200, cursor: { seq: 2 } },
  ])
  expect(feed.window.getSnapshot()).toMatchObject({ epoch, firstSeq: 1, hasOlder: false })
  expect(await feed.readBack(1, AbortSignal.abort())).toBe(false)
  feed.dispose()
})

it('opens a turn on live delivery only, not on history replay', async () => {
  vi.useFakeTimers()
  const { feed, fake } = setup()
  const history = timelinePage([prompt])
  history.entries = history.entries.map(entry => ({ ...entry, turnId: 'past' }))
  fake.answer('timeline.fetch', () => history)
  await feed.start()
  expect(feed.turns.resolve(feed.rows).kind).toBe('interrupted')
  const watch = fake.watches('timeline.watch')[0]
  watch?.update(timelineRow(prompt, 2, { event: { type: 'timeline', turnId: 'now', provider: 'claude', item: prompt } }))
  await vi.advanceTimersByTimeAsync(0)
  expect(feed.turns.resolve(feed.rows.slice(1)).kind).toBe('running')
  watch?.update(timelineRow(prompt, 3, { event: { type: 'turn_completed', provider: 'claude', turnId: 'now' } }))
  await vi.advanceTimersByTimeAsync(0)
  expect(feed.turns.resolve(feed.rows.slice(1)).kind).toBe('completed')
  feed.dispose()
})
