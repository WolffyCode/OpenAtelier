/** One events subscription routes each parent and read-only CLI child independently. */
import { afterEach, expect, it, vi } from 'vitest'
import { agentSnapshot, createBackendError, createFakeBackend } from '@openatelier/backend-client/testing'
import type { AgentBackgroundWorkItem, ProviderSubagentListPayload, ProviderSubagentTimelinePayload } from '@openatelier/backend-contract'
import { TaskStore, canStop, managedStatus } from '../src/client/tasks/store.ts'
import { RowTranscript } from '../src/client/transcript/timeline-transcript.ts'
import { timelineDictionaries } from '../src/client/transcript/locales.ts'

const parentAgentId = 'parent'
const subagentId = 'child'
const time = '2026-01-01T00:00:00Z'
const child: ProviderSubagentListPayload['subagents'][number] = {
  id: subagentId, parentAgentId, provider: 'claude', status: 'running', toolCallId: 'start', title: 'test',
  description: null, createdAt: time, updatedAt: time,
}
const item: AgentBackgroundWorkItem = {
  id: 'work', kind: 'monitor', description: 'check', startedAt: time, canStop: true, stopToken: 'first',
}
const agent = agentSnapshot({ id: parentAgentId, backgroundWork: { count: 1 } })
const tick = () => vi.advanceTimersByTimeAsync(0)

function setup() {
  vi.useFakeTimers()
  const fake = createFakeBackend()
  fake.answerWatch('events.watch', () => ({ subscriptionId: 'watch' }))
  fake.answer('tasks.subagents', id => ({
    requestId: 'read', parentAgentId: id, error: null,
    subagents: id === parentAgentId ? [child, { ...child, id: 'archived', archivedAt: time }] : [],
  }))
  fake.answer('tasks.background', () => [item])
  const store = new TaskStore(fake.backend.host(fake.hostId))
  const tasks = store.open(agent)
  const watch = fake.watches('events.watch')[0]
  if (!watch) throw new Error('Missing events subscription')
  return { fake, tasks, store, watch }
}

afterEach(() => { vi.useRealTimers() })

it('routes a single watch to two parents, drops archived tasks and refreshes both after reconnect', async () => {
  const { fake, store, tasks, watch } = setup()
  const other = store.open(agentSnapshot({ id: 'other' }))
  await tick()
  expect(fake.watches('events.watch')).toHaveLength(1)
  expect(fake.requests('tasks.background')).toHaveLength(1)
  expect(tasks.state.getSnapshot().subagents).toEqual([child])
  watch.update({ type: 'agent.provider_subagents.update', payload: { kind: 'upsert', subagent: { ...child, status: 'failed' } } })
  await tick()
  expect(tasks.state.getSnapshot().subagents[0]?.status).toBe('failed')
  expect(other.state.getSnapshot().subagents).toEqual([])
  fake.losePaseo()
  fake.restorePaseo()
  await tick()
  expect(fake.requests('tasks.subagents')).toHaveLength(4)
  expect(fake.requests('tasks.background')).toHaveLength(2)
  store.dispose()
  expect(watch.isOpen).toBe(false)
})

it('uses the child snapshot instead of letting a failed agent stay running', () => {
  const running = agentSnapshot({ status: 'running', activeTurn: { turnId: 'previous', startedAt: time } })
  expect(managedStatus(running)).toBe('running')
  expect(managedStatus({ ...running, status: 'error', lastError: 'failed' })).toBe('failed')
})

it('retains the last good list on read failure and never lets an old read overwrite live changes', async () => {
  const { fake, store, tasks, watch } = setup()
  await tick()
  fake.answer('tasks.subagents', () => { throw new Error('read failed') })
  await tasks.refresh()
  expect(tasks.state.getSnapshot()).toMatchObject({ subagents: [child], subagentError: 'read failed' })
  const delayed = Promise.withResolvers<ProviderSubagentListPayload>()
  fake.answer('tasks.subagents', () => delayed.promise)
  const reading = tasks.refresh()
  watch.update({ type: 'agent.provider_subagents.update', payload: { kind: 'remove', parentAgentId, subagentId } })
  await tick()
  delayed.resolve({ parentAgentId, requestId: 'old', error: null, subagents: [child] })
  await reading
  expect(tasks.state.getSnapshot().subagents).toEqual([])
  store.dispose()
})

it('never archives an empty selection and preserves skipped tasks', async () => {
  const { fake, tasks, store, watch } = setup()
  await tick()
  await tasks.archive([])
  expect(fake.requests('tasks.archiveSubagents')).toHaveLength(0)
  const done = { ...child, status: 'completed' as const }
  for (const id of ['first', subagentId]) {
    watch.update({ type: 'agent.provider_subagents.update', payload: { kind: 'upsert', subagent: { ...done, id } } })
  }
  await tick()
  fake.answer('tasks.archiveSubagents', id => ({
    parentAgentId: id, requestId: 'archive', archived: [{ subagentId: 'first', archivedAt: time }], skippedIds: [subagentId], error: null,
  }))
  await tasks.archive(['first', subagentId])
  expect(fake.requests('tasks.archiveSubagents')[0]?.args).toEqual([parentAgentId, { subagentIds: ['first', subagentId] }])
  expect(tasks.state.getSnapshot().subagents).toEqual([done])
  store.dispose()
})

it('retries a failed stop with the latest entire item, waiting for its disappearance', async () => {
  const { fake, tasks, store, watch } = setup()
  await tick()
  expect(canStop({ ...item, canStop: false })).toBe(false)
  expect(canStop({ ...item, stopToken: '' })).toBe(false)
  fake.answer('tasks.stopBackground', () => { throw new Error('stop failed') })
  await tasks.stop(item.id)
  expect(tasks.state.getSnapshot().stops.get(item.id)).toMatchObject({ status: 'failed', reason: 'stop failed' })
  const latest = { ...item, stopToken: 'later', kind: 'shell' }
  watch.update({ type: 'agent.background_work.update', payload: { agentId: parentAgentId, items: [latest] } })
  await tick()
  fake.answer('tasks.stopBackground', () => undefined)
  await tasks.stop(item.id)
  expect(fake.requests('tasks.stopBackground')[1]?.args).toEqual([parentAgentId, latest])
  expect(tasks.state.getSnapshot().background).toEqual([latest])
  watch.update({ type: 'agent.background_work.update', payload: { agentId: parentAgentId, items: [] } })
  await tick()
  expect(tasks.state.getSnapshot().background).toEqual([])
  store.dispose()
})

function page(seq: number, epoch = 'e'): ProviderSubagentTimelinePayload {
  const cursor = { seq, epoch }
  return {
    requestId: 'read', parentAgentId, subagentId, provider: 'claude', epoch, direction: 'tail', startCursor: cursor, endCursor: cursor,
    reset: false, staleCursor: false, gap: false, hasOlder: seq > 1, hasNewer: false, error: null,
    window: { minSeq: 1, maxSeq: seq, nextSeq: seq + 1 }, rows: [{ seq, timestamp: time, item: { type: 'user_message', text: `row ${seq}` } }],
  }
}

it('shares the transcript for a CLI task, loads earlier rows, fills a gap and resets on a new epoch', async () => {
  const { fake, store, tasks, watch } = setup()
  await tick()
  fake.answer('tasks.subagentTimeline', () => page(2))
  const feed = tasks.history(child)
  await feed.resume()
  fake.answer('tasks.subagentTimeline', () => ({ ...page(1), direction: 'before' }))
  await feed.older()
  const push = (seq: number, epoch: string) => {
    watch.update({ type: 'agent.provider_subagents.update', payload: {
      kind: 'timeline', parentAgentId, subagentId, seq, epoch, provider: 'claude', timestamp: time, item: { type: 'assistant_message', text: 'ok' },
    } })
  }
  push(3, 'e')
  await tick()
  fake.answer('tasks.subagentTimeline', () => ({ ...page(4), direction: 'after' }))
  push(5, 'e')
  await tick()
  expect(feed.rows.map(row => row.seqStart)).toEqual([1, 2, 3, 4, 5])
  expect(fake.requests('tasks.subagentTimeline').map(request => request.args[2])).toEqual([
    { direction: 'tail', limit: 40 }, { direction: 'before', limit: 40, cursor: { epoch: 'e', seq: 2 } },
    { direction: 'after', limit: 40, cursor: { epoch: 'e', seq: 3 } },
  ])
  watch.update({ type: 'agent.provider_subagents.update', payload: { kind: 'upsert', subagent: { ...child, status: 'completed' } } })
  await tick()
  const transcript = new RowTranscript({ task: feed.task, words: timelineDictionaries.zh, model: { provider: 'claude', model: '' } })
  const { events } = transcript.open(feed.rows, feed.turns)
  expect(events.filter(event => event.type === 'turn/end')).toMatchObject([{ data: { reason: { kind: 'completed' } } }])
  fake.answer('tasks.subagentTimeline', () => page(1, 'new'))
  push(1, 'new')
  await tick()
  expect(feed.rows.map(row => row.id)).toEqual(['new/1'])
  store.dispose()
})

it('redacts a rejected child-history read before showing its reason and preserves prior content', async () => {
  const { fake, store, tasks } = setup()
  await tick()
  fake.answer('tasks.subagentTimeline', () => page(2))
  const feed = tasks.history(child)
  await feed.resume()
  fake.answer('tasks.subagentTimeline', () => { throw createBackendError({ message: 'internal', userMessage: 'failed sk-TEST-NOT-A-KEY-123456' }) })
  await feed.older()
  expect(feed.status.getSnapshot().error).toBe('failed ••••')
  expect(feed.rows).toHaveLength(1)
  store.dispose()
})
