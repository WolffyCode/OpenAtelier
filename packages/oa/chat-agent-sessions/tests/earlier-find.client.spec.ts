/** Searching old messages downloads positions only. The same feed reads the user-selected window. */
import { expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { createFakeBackend, timelinePage } from '@openatelier/backend-client/testing'
import type { AgentTimelineSearchPayload as Page, ProviderSubagentTimelinePayload } from '@openatelier/backend-contract'
import { HistoryFind } from '../src/client/history/find.ts'
import { TimelineFeed } from '../src/client/timeline-sync/feed.ts'
import { TaskFeed } from '../src/client/tasks/feed.ts'

const session = brandString<SessionId>('session')
const agentId = 'agent-1'
const epoch = 'epoch-1'
const prompt = { type: 'user_message', text: 'test' } as const
const hit = (seq: number, count = 1) => ({ seq, count, role: 'user' as const })
const results = (locations: Page['locations'], nextCursor: number | null = null): Page => ({
  agentId, epoch, locations, nextCursor, requestId: 'search', error: null,
})

async function setup(firstSeq = 300) {
  const fake = createFakeBackend()
  fake.answerWatch('timeline.watch', agentIds => ({ agentIds, requestId: 'read', subscriptionId: 'watch' }))
  fake.answer('timeline.fetch', () => timelinePage([prompt], {
    hasOlder: firstSeq > 1, window: { minSeq: firstSeq, maxSeq: firstSeq, nextSeq: firstSeq + 1 },
  }))
  const { timeline } = fake.backend.host(fake.hostId)
  const feed = new TimelineFeed(timeline, agentId)
  await feed.start()
  const find = new HistoryFind(new Map([[session, { timeline, feed }]]))
  const controller = new AbortController()
  const read = (query = 'test') => find.earlier(session, query, controller.signal)[Symbol.asyncIterator]()
  return { fake, feed, find, read, controller }
}

it('accumulates 200-message batches and stops at the visible prefix without downloading history', async () => {
  const { fake, feed, read } = await setup()
  fake.answer('timeline.search', ({ cursor }) => cursor === undefined
    ? results(Array.from({ length: 200 }, (_, i) => hit(i + 1)), 200)
    : results([hit(201, 3), hit(300), hit(340)], 340))
  const batches = read('  TeSt   a.b(  ')
  const first = await batches.next()
  expect(first.value).toHaveLength(200)
  const next = await batches.next()
  expect(next.value).toHaveLength(201)
  expect(next.value).toContainEqual({ seq: 201, count: 3 })
  expect(first.value).toHaveLength(200)
  expect((await batches.next()).done).toBe(true)
  expect(fake.requests('timeline.search').map(request => request.args[0])).toEqual([
    { agentId, query: 'TeSt   a.b(' }, { agentId, query: 'TeSt   a.b(', cursor: 200 },
  ])
  expect(fake.requests('timeline.fetch')).toHaveLength(1)
  feed.dispose()
})

it('skips blank queries and fully loaded histories', async () => {
  const { fake, feed, read } = await setup(1)
  expect((await read().next()).done).toBe(true)
  expect((await read('  ').next()).done).toBe(true)
  expect(fake.requests('timeline.search')).toHaveLength(0)
  feed.dispose()
})

it('reports an interrupted second batch and rejects a mismatched epoch', async () => {
  const { fake, feed, read } = await setup()
  fake.answer('timeline.search', ({ cursor }) => {
    if (cursor) throw new Error('unavailable')
    return results([hit(1)], 1)
  })
  const batches = read()
  expect((await batches.next()).value).toEqual([{ seq: 1, count: 1 }])
  await expect(batches.next()).rejects.toThrow('unavailable')
  fake.answer('timeline.search', () => ({ ...results([]), epoch: 'new' }))
  await expect(read().next()).rejects.toThrow(/history/i)
  feed.dispose()
})

it('discards a response after the caller changed the query or closed search', async () => {
  const { fake, feed, read, controller } = await setup()
  const pending = Promise.withResolvers<Page>()
  fake.answer('timeline.search', () => pending.promise)
  const answer = read().next()
  controller.abort()
  pending.resolve(results([hit(1)]))
  expect((await answer).done).toBe(true)
  feed.dispose()
})

it('rechecks the window after a manual prepend and does not count a loaded hit twice', async () => {
  const { fake, feed, read, find, controller } = await setup(3)
  fake.answer('timeline.search', () => results([hit(1), hit(2)]))
  fake.answer('timeline.fetch', () => timelinePage([prompt], {
    direction: 'before', window: { minSeq: 2, maxSeq: 2, nextSeq: 3 }, hasOlder: true,
  }))
  const batches = read()
  expect(await find.readBack(session, 2, controller.signal)).toBe(true)
  expect(find.window(session).getSnapshot()?.firstSeq).toBe(2)
  expect((await batches.next()).value).toEqual([{ seq: 1, count: 1 }])
  feed.dispose()
})

it('loads CLI task history to the beginning without inventing locations or sending a parent search', async () => {
  const fake = createFakeBackend()
  const time = '2026-01-01T00:00:00Z'
  const feed = new TaskFeed(fake.backend.host(fake.hostId).tasks, {
    id: 'child', parentAgentId: agentId, title: null, description: null, status: 'completed', provider: 'codex',
    createdAt: time, updatedAt: time, toolCallId: null,
  })
  fake.answer('tasks.subagentTimeline', (parentAgentId, subagentId, options): ProviderSubagentTimelinePayload => {
    const seq = (options?.cursor?.seq ?? 4) - 1
    return {
      parentAgentId, subagentId, epoch, requestId: 'read', provider: 'codex', reset: false, staleCursor: false, gap: false,
      direction: options?.direction ?? 'tail', hasOlder: seq > 1, hasNewer: false, error: null,
      startCursor: { seq, epoch }, endCursor: { seq, epoch }, window: { minSeq: 1, maxSeq: 3, nextSeq: 4 },
      rows: [{ seq, item: prompt, timestamp: time }],
    }
  })
  await feed.resume()
  const find = new HistoryFind(new Map([[session, { feed }]]))
  const hits = find.earlier(session, 'test', new AbortController().signal)
  expect((await hits[Symbol.asyncIterator]().next()).done).toBe(true)
  expect(feed.rows.map(row => row.seqStart)).toEqual([1, 2, 3])
  expect(fake.requests('timeline.search')).toHaveLength(0)
  feed.dispose()
})
