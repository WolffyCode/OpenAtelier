/** The same window can be scrolled, rewound and reconnected during an outstanding page read. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { FetchAgentTimelinePayload, ProviderSubagentTimelinePayload } from '@openatelier/backend-contract'
import { agentSnapshot, createFakeBackend, createBackendError, timelinePage, timelineRow } from '@openatelier/backend-client/testing'
import { afterEach, expect, it, vi } from 'vitest'
import { TimelineFeed } from '../src/client/timeline-sync/feed.ts'
import { HistoryFind } from '../src/client/history/find.ts'
import { TaskFeed, type Child } from '../src/client/tasks/feed.ts'
import { TaskStore } from '../src/client/tasks/store.ts'

const session = brandString<SessionId>('session')
const prompt = { type: 'user_message', text: 'go' } as const
const answer = { type: 'assistant_message', text: 'done' } as const
const id = 'agent-1'
const epoch = 'epoch-1'
const tick = () => vi.advanceTimersByTimeAsync(0)
const win = (minSeq: number, maxSeq: number) => ({ minSeq, maxSeq, nextSeq: maxSeq + 1 })
function setup(first: () => FetchAgentTimelinePayload | Promise<FetchAgentTimelinePayload> = () => timelinePage([prompt])) {
  vi.useFakeTimers()
  const fake = createFakeBackend()
  fake.answerWatch('timeline.watch', agentIds => ({ agentIds, subscriptionId: 'w', requestId: 'w' }))
  fake.answer('timeline.fetch', first)
  const timeline = fake.backend.host(fake.hostId).timeline
  const feed = new TimelineFeed(timeline, id)
  disposers.push(() => { feed.dispose() })
  feed.connection('online')
  return { fake, feed, timeline }
}
function firstWatch(fake: ReturnType<typeof createFakeBackend>) {
  const watch = fake.watches('timeline.watch')[0]
  if (!watch) throw new Error('Expected an open watch')
  return watch
}

const rewind = (retireFromSeq: number, seq: number) => ({
  type: 'agent.timeline.rewind', payload: { agentId: id, epoch, retireFromSeq, seq },
} as const)
const disposers: (() => void)[] = []
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose()
  vi.useRealTimers()
})

it('keeps failed gap recovery visible after another live update', async () => {
  const { feed, fake } = setup()
  await feed.start()
  fake.answer('timeline.fetch', () => { throw new Error('read failed') })
  const w = firstWatch(fake)
  w.update(timelineRow(answer, 3))
  await vi.advanceTimersByTimeAsync(30_000)
  expect(feed.status.getSnapshot().error).toBeDefined()
  w.update(timelineRow(answer, 4))
  await vi.advanceTimersByTimeAsync(30_000)
  expect(feed.rows).toHaveLength(1)
  expect(feed.status.getSnapshot().error).toBeDefined()
})

it('can reopen online while prepending a page', async () => {
  const { feed, fake } = setup(() => timelinePage([prompt], { window: win(5, 5), hasOlder: true }))
  await feed.start()
  firstWatch(fake).fail(createBackendError({ message: 'too far behind', code: 'DAEMON_CONNECTION_LOST' }))
  await vi.advanceTimersByTimeAsync(30_000)
  const opened = fake.watches('timeline.watch').length
  fake.answer('timeline.fetch', () => timelinePage([prompt], { direction: 'before', window: win(4, 4) }))
  await feed.older()
  expect(opened).toBe(2)
})

it('does not report an offline subscription as unreadable history', async () => {
  const { feed, fake } = setup()
  await feed.start()
  fake.loseBackend()
  feed.connection('reconnecting')
  await tick()
  expect(feed.status.getSnapshot().error).toBeUndefined()
})

it('searches older messages after rewinding the entire visible tail', async () => {
  const { feed, fake, timeline } = setup(() => timelinePage([prompt], { window: win(300, 300), hasOlder: true }))
  await feed.start()
  firstWatch(fake).update(rewind(300, 301))
  await tick()
  expect(feed.rows).toHaveLength(0)
  fake.answer('timeline.search', () => ({
    agentId: id, epoch, requestId: 's', error: null, nextCursor: null, locations: [{ seq: 7, role: 'user', count: 1 }],
  }))
  const find = new HistoryFind(new Map([[session, { feed, timeline }]]))
  const got = []
  for await (const hits of find.earlier(session, 'x', new AbortController().signal)) got.push(hits)
  expect(got.at(-1)).toEqual([{ seq: 7, count: 1 }])
})

it('does not restart search for an old retirement encountered on prepend', async () => {
  const { feed, fake } = setup(() => timelinePage([prompt], { window: win(300, 300), hasOlder: true }))
  await feed.start()
  const before = feed.window.getSnapshot()
  fake.answer('timeline.fetch', () => ({
    ...timelinePage([prompt], { direction: 'before', window: win(250, 299), hasOlder: true }),
    endCursor: { epoch, seq: 299 }, retirements: [{ retireFromSeq: 255, seq: 260 }],
  }))
  await feed.older()
  expect(feed.window.getSnapshot()?.rewind).toBe(before?.rewind)
})

it('advances the window after a long same-epoch disconnection', async () => {
  const { feed, fake } = setup(() => timelinePage([prompt], { window: win(261, 300), hasOlder: true }))
  await feed.start()
  const a = feed.window.getSnapshot()
  fake.answer('timeline.fetch', (_, options) => options?.direction === 'after'
    ? { ...timelinePage([prompt], { direction: 'after', window: win(301, 340) }), hasNewer: true }
    : timelinePage([prompt], { window: win(361, 400), hasOlder: true }))
  fake.losePaseo()
  feed.connection('reconnecting')
  fake.restorePaseo()
  feed.connection('online')
  await tick()
  const b = feed.window.getSnapshot()
  expect([a, b]).toEqual([{ epoch, firstSeq: 261, hasOlder: true }, { epoch, firstSeq: 361, hasOlder: true }])
})

it('does not publish coverage before the first tail arrives', async () => {
  const wait = Promise.withResolvers<FetchAgentTimelinePayload>()
  const { feed, fake } = setup(() => wait.promise)
  void feed.start()
  await tick()
  fake.answer('timeline.fetch', () => timelinePage([answer], { direction: 'after', window: win(301, 301) }))
  firstWatch(fake).update(timelineRow(answer, 301))
  await tick()
  expect(feed.window.getSnapshot()).toBeUndefined()
  wait.resolve(timelinePage([prompt], { window: win(300, 300), hasOlder: true }))
  await tick()
  expect(feed.window.getSnapshot()?.hasOlder).toBe(true)
  expect(feed.rows).toHaveLength(2)
})

it('discards retired and superseded positions while loading an earlier page', async () => {
  const { feed, fake } = setup(() => timelinePage([prompt], { window: win(300, 300), hasOlder: true }))
  await feed.start()
  const w = firstWatch(fake)
  let wait = Promise.withResolvers<FetchAgentTimelinePayload>()
  fake.answer('timeline.fetch', () => wait.promise)
  const signal = new AbortController().signal
  const both = Promise.all([feed.readBack(10, signal), feed.older()])
  await tick()
  expect(fake.requests('timeline.fetch')).toHaveLength(2)
  w.update(rewind(290, 301))
  await tick()
  wait.resolve({
    ...timelinePage([prompt, answer], { direction: 'before', window: win(289, 290), hasOlder: false }), endCursor: { epoch, seq: 299 },
  })
  await both
  expect(feed.rows.map(r => r.seqStart)).toEqual([289])
  const next = setup(() => timelinePage([prompt], { window: win(300, 300), hasOlder: true }))
  await next.feed.start()
  wait = Promise.withResolvers<FetchAgentTimelinePayload>()
  next.fake.answer('timeline.fetch', () => wait.promise)
  const r = next.feed.readBack(10, signal)
  await tick()
  firstWatch(next.fake).update(timelineRow(prompt, 1, { epoch: 'epoch-2' }))
  await tick()
  wait.resolve(timelinePage([prompt], { direction: 'before', window: win(299, 299), hasOlder: true }))
  expect(await r).toBe(false)
  expect(next.feed.rows.map(row => row.id)).toEqual(['epoch-2/1'])
})

it('cancels scheduled reads and subscriptions on release', async () => {
  const { feed, fake } = setup()
  await feed.start()
  fake.answer('timeline.fetch', () => { throw new Error('x') })
  firstWatch(fake).update(timelineRow(answer, 3))
  await tick()
  feed.release()
  const n = fake.requests('timeline.fetch').length
  feed.connection('reconnecting')
  feed.connection('online')
  await feed.retry()
  await feed.replace()
  await feed.older()
  await vi.advanceTimersByTimeAsync(60_000)
  expect(fake.requests('timeline.fetch')).toHaveLength(n)
  expect(fake.watches('timeline.watch')).toHaveLength(1)
})
const time = '2026-01-01T00:00:00Z'
const child: Child = {
  id: 'c', parentAgentId: id, provider: 'claude', status: 'running', toolCallId: 't',
  title: '', description: null, createdAt: time, updatedAt: time,
}
function page(seq: number, direction: 'tail' | 'before' = 'tail'): ProviderSubagentTimelinePayload {
  return {
    requestId: 'read', parentAgentId: id, subagentId: 'c', provider: 'claude', epoch, direction,
    reset: false, staleCursor: false, gap: false, hasOlder: seq > 1, hasNewer: false, error: null,
    startCursor: { epoch, seq }, endCursor: { epoch, seq }, window: win(1, 9), rows: [{ seq, timestamp: time, item: prompt }],
  }
}
const live = (seq: number) => ({
  kind: 'timeline', parentAgentId: id, subagentId: 'c', seq, epoch, provider: 'claude', timestamp: time, item: answer,
} as const)
it('keeps a child gap error across an independent prepend', async () => {
  const { fake } = setup()
  const feed = new TaskFeed(fake.backend.host(fake.hostId).tasks, child)
  fake.answer('tasks.subagentTimeline', () => page(5))
  await feed.resume()
  fake.answer('tasks.subagentTimeline', () => { throw new Error('no') })
  await feed.receive(live(8))
  expect(feed.status.getSnapshot().error).toBe('no')
  fake.answer('tasks.subagentTimeline', () => page(4, 'before'))
  await feed.older()
  expect(feed.rows.map(r => r.seqStart)).toEqual([4, 5])
  expect(feed.status.getSnapshot().error).toBe('no')
})

it('offers another stop when the work returns after a failed stop', async () => {
  const { fake } = setup()
  const item = { id: 'w', kind: 'shell', description: null, startedAt: time, canStop: true, stopToken: 'a' }
  fake.answerWatch('events.watch', () => ({ subscriptionId: 'e' }))
  fake.answer('tasks.subagents', () => ({ requestId: '', parentAgentId: id, error: null, subagents: [] }))
  fake.answer('tasks.background', () => [item])
  fake.answer('tasks.stopBackground', () => { throw new Error('timeout') })
  const store = new TaskStore(fake.backend.host(fake.hostId))
  disposers.push(() => { store.dispose() })
  const tasks = store.open(agentSnapshot({ id, backgroundWork: { count: 1 } }))
  await tick()
  await tasks.stop('w')
  tasks.background([])
  expect(tasks.state.getSnapshot().stops.get('w')?.status).toBe('gone')
  tasks.background([item])
  expect(tasks.state.getSnapshot().stops.get('w')?.status).toBe('failed')
})

it('reopens an events stream that fails without losing connectivity', async () => {
  const { fake } = setup()
  fake.answerWatch('events.watch', () => ({ subscriptionId: 'e' }))
  fake.answer('tasks.subagents', () => ({ requestId: '', parentAgentId: id, error: null, subagents: [] }))
  const store = new TaskStore(fake.backend.host(fake.hostId))
  disposers.push(() => { store.dispose() })
  store.open(agentSnapshot({ id }))
  await tick()
  fake.watches('events.watch')[0]?.fail(createBackendError({ message: 'behind', code: 'DAEMON_CONNECTION_LOST' }))
  await vi.advanceTimersByTimeAsync(30_000)
  expect(fake.watches('events.watch')).toHaveLength(2)
})

it('cancels both replacement and gap retries on dispose', async () => {
  const { feed, fake } = setup()
  await feed.start()
  fake.answer('timeline.fetch', () => { throw new Error('x') })
  const w = firstWatch(fake)
  w.update(timelineRow(answer, 3))
  await tick()
  w.update({ type: 'agent.timeline.replacement', payload: { agentId: id, epoch: 'epoch-2' } })
  await tick()
  const n = fake.requests('timeline.fetch').length
  expect(n).toBe(3)
  feed.dispose()
  await vi.advanceTimersByTimeAsync(60_000)
  expect(fake.requests('timeline.fetch')).toHaveLength(n)
})

it('keeps a running turn open across an isolated subscription failure', async () => {
  const { feed, fake } = setup()
  await feed.start()
  const w = firstWatch(fake)
  w.update(timelineRow(prompt, 2, { event: { type: 'timeline', turnId: 'now', provider: 'claude', item: prompt } }))
  await tick()
  fake.answer('timeline.fetch', () => timelinePage([prompt], { direction: 'after', window: win(3, 3) }))
  w.fail(createBackendError({ message: 'The reader fell too far behind', code: 'DAEMON_CONNECTION_LOST' }))
  await vi.advanceTimersByTimeAsync(30_000)
  expect(fake.watches('timeline.watch')).toHaveLength(2)
  expect(feed.turns.resolve(feed.rows.slice(1)).kind).toBe('running')
  expect(feed.status.getSnapshot().error).toBeUndefined()
})

it('rejects starting a disposed feed immediately', async () => {
  const { feed } = setup()
  feed.dispose()
  await expect(feed.start()).rejects.toMatchObject({ name: 'AbortError' })
})

it('recovers new epoch rows that arrive during a reset read', async () => {
  const { feed, fake } = setup(() => timelinePage([prompt], { window: win(9, 9) }))
  await feed.start()
  const wait = Promise.withResolvers<FetchAgentTimelinePayload>()
  fake.answer('timeline.fetch', () => wait.promise)
  fake.losePaseo()
  feed.connection('reconnecting')
  fake.restorePaseo()
  feed.connection('online')
  await tick()
  firstWatch(fake).update(timelineRow(answer, 2, { epoch: 'e2' }))
  await tick()
  fake.answer('timeline.fetch', () => timelinePage([answer], { epoch: 'e2', direction: 'after', window: win(2, 2) }))
  wait.resolve({ ...timelinePage([prompt], { epoch: 'e2', direction: 'after' }), reset: true, staleCursor: true })
  await vi.advanceTimersByTimeAsync(10_000)
  expect(feed.rows.map(r => r.id)).toEqual(['e2/1', 'e2/2'])
})

it('applies a new epoch rewind delivered while the reset page is in flight', async () => {
  const { feed, fake } = setup()
  await feed.start()
  const reset = Promise.withResolvers<FetchAgentTimelinePayload>()
  fake.answer('timeline.fetch', () => reset.promise)
  fake.losePaseo()
  fake.restorePaseo()
  await tick()
  const next = 'epoch-2'
  const retirement = { retireFromSeq: 3, seq: 5 }
  firstWatch(fake).update({ type: 'agent.timeline.rewind', payload: { agentId: id, epoch: next, ...retirement } })
  await tick()
  fake.answer('timeline.fetch', () => timelinePage([], {
    direction: 'after', epoch: next, startCursor: { epoch: next, seq: 5 }, endCursor: { epoch: next, seq: 5 },
    window: win(1, 5), retirements: [retirement],
  }))
  reset.resolve(timelinePage([prompt, answer, prompt, answer], { epoch: next, direction: 'after', reset: true }))
  await tick()
  expect(feed.rows.map(row => row.seqStart)).toEqual([1, 2])
  expect(feed.window.getSnapshot()?.rewind).toBe(5)
  expect(fake.requests('timeline.fetch').at(-1)?.args[1]?.cursor).toEqual({ epoch: next, seq: 4 })
})

it.each(['row', 'rewind'])('stops after a single check for a late %s from a previous epoch', async (kind) => {
  const { feed, fake } = setup()
  await feed.start()
  let checks = 0
  fake.answer('timeline.fetch', () => {
    checks++
    if (checks > 1) throw new Error('Repeated an obsolete read')
    return timelinePage([], { direction: 'after', window: win(1, 1) })
  })
  const old = 'epoch-0'
  const watch = firstWatch(fake)
  if (kind === 'row') watch.update(timelineRow(answer, 9, { epoch: old }))
  else watch.update({ type: 'agent.timeline.rewind', payload: { agentId: id, epoch: old, retireFromSeq: 3, seq: 9 } })
  await vi.advanceTimersByTimeAsync(30_000)
  expect(checks).toBe(1)
  expect(feed.rows.map(row => row.id)).toEqual(['epoch-1/1'])
  expect(feed.status.getSnapshot().error).toBeUndefined()
})

it('keeps the read failure until every missing page has arrived', async () => {
  const { feed, fake } = setup()
  await feed.start()
  fake.answer('timeline.fetch', () => { throw new Error('read failed') })
  firstWatch(fake).update(timelineRow(answer, 9))
  await vi.advanceTimersByTimeAsync(30_000)
  expect(feed.status.getSnapshot().error).toBeDefined()
  const rest = Promise.withResolvers<FetchAgentTimelinePayload>()
  fake.answer('timeline.fetch', (_, options) => options?.cursor?.seq === 1
    ? timelinePage([answer], { direction: 'after', window: win(2, 2), hasNewer: true })
    : rest.promise)
  const retry = feed.retry()
  await tick()
  expect(fake.requests('timeline.fetch').at(-1)?.args[1]?.cursor?.seq).toBe(2)
  expect(feed.status.getSnapshot().error).toBeDefined()
  rest.resolve(timelinePage(Array.from({ length: 7 }, () => answer), { direction: 'after', window: win(3, 9) }))
  await retry
  expect(feed.status.getSnapshot().error).toBeUndefined()
})

it('waits for the connection instead of using up task subscription retries while offline', async () => {
  const { fake } = setup()
  fake.answerWatch('events.watch', () => ({ subscriptionId: 'tasks' }))
  fake.answer('tasks.subagents', parentAgentId => ({ requestId: 'read', parentAgentId, error: null, subagents: [] }))
  const store = new TaskStore(fake.backend.host(fake.hostId))
  disposers.push(() => { store.dispose() })
  store.open(agentSnapshot({ id }))
  await tick()
  store.connection(false)
  fake.loseBackend()
  await vi.advanceTimersByTimeAsync(30_000)
  store.open(agentSnapshot({ id: 'agent-2' }))
  await tick()
  expect(fake.watches('events.watch')).toHaveLength(1)
  store.connection(true)
  await tick()
  expect(fake.watches('events.watch')).toHaveLength(2)
})
