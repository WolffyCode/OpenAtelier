/** Schedule sync, provisional actions and failures with an isolated backend. */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { agentSnapshot, createBackendError, createFakeBackend } from '@openatelier/backend-client/testing'
import type { AgentSnapshotPayload, BackendCalls } from '@openatelier/backend-contract'
import { expect, it, onTestFinished, vi } from 'vitest'
import type { Schedule } from '../src/client/state.ts'
import { createScheduleStore } from '../src/client/store.ts'

const start = '2026-02-01T12:00:00.000Z'
const next = '2026-02-01T12:01:00.000Z'
const schedule = {
  id: 'first', name: 'News', prompt: 'Read', cadence: { type: 'cron', expression: '* * * * *' },
  target: { type: 'agent', agentId: 'chat' }, status: 'active', createdAt: start, updatedAt: start,
  nextRunAt: next, lastRunAt: null, expiresAt: null, pausedAt: null, maxRuns: null,
} as const satisfies Schedule
const success = { requestId: 'one', error: null }
const tick = async () => { await vi.advanceTimersByTimeAsync(0) }

function setup(rows: Schedule[] = [schedule]) {
  vi.useFakeTimers()
  vi.setSystemTime(Date.parse(start))
  const fake = createFakeBackend()
  const phase = createSnapshotStore<'loading' | 'stale' | 'ready'>('ready')
  const agents = createSnapshotStore<ReadonlyMap<string, AgentSnapshotPayload>>(new Map())
  const controller = new AbortController()
  fake.answer('schedule.list', () => ({ ...success, schedules: rows }))
  const store = createScheduleStore(fake.backend.host(fake.hostId), { phase, agents }, controller.signal)
  onTestFinished(() => {
    controller.abort()
    vi.useRealTimers()
  })
  return { fake, store, phase, agents, controller, reads: () => fake.requests('schedule.list').length }
}

it('coalesces refreshes, checks the foreground age and schedules only the next visible occurrence', async () => {
  const { store, reads, controller } = setup([schedule, { ...schedule, id: 'later', nextRunAt: '2026-02-01T13:00:00Z' }])
  store.refresh()
  store.refresh()
  store.showing(['first', 'later'])
  await tick()
  expect(reads()).toBe(1)
  expect(vi.getTimerCount()).toBe(1)
  await vi.advanceTimersByTimeAsync(5000)
  store.foreground()
  await tick()
  expect(reads()).toBe(1)
  await vi.advanceTimersByTimeAsync(1)
  store.foreground()
  await tick()
  expect(reads()).toBe(2)
  await vi.advanceTimersByTimeAsync(56_998)
  expect(reads()).toBe(2)
  await vi.advanceTimersByTimeAsync(1)
  expect(reads()).toBe(3)
  await vi.advanceTimersByTimeAsync(20_000)
  expect(reads()).toBe(3)
  controller.abort()
  expect(vi.getTimerCount()).toBe(0)
})

it('reads when nonrunning work changes and only follows turn boundaries on heartbeat targets', async () => {
  const { agents, reads } = setup()
  const target = agentSnapshot({ id: 'chat' })
  const other = agentSnapshot({ id: 'other' })
  agents.set(new Map([['chat', target], ['other', other]]))
  await tick()
  agents.set(new Map([['chat', target], ['other', { ...other, status: 'running' }]]))
  await tick()
  expect(reads()).toBe(1)
  agents.set(new Map([['chat', { ...target, status: 'running' }]]))
  await tick()
  agents.set(new Map([['chat', target]]))
  await tick()
  expect(reads()).toBe(3)
  agents.set(new Map([['other', { ...other, backgroundWork: { count: 2, runningCount: 1 } }]]))
  await tick()
  agents.set(new Map())
  await tick()
  expect(reads()).toBe(5)
})

it('retains the last good list on an error and loads run counts only for limited completed heartbeats', async () => {
  const limited = { ...schedule, maxRuns: 3, status: 'completed' as const }
  const { fake, store } = setup([limited, { ...schedule, id: 'active' }])
  fake.answer('schedule.logs', () => ({ ...success, runs: [] }))
  await tick()
  expect(fake.requests('schedule.logs').map(call => call.args)).toEqual([[{ id: limited.id }]])
  expect(store.getSnapshot().logs.get(limited.id)?.runs).toEqual([])
  const previous = store.getSnapshot().schedules
  fake.answer('schedule.list', () => ({ requestId: 'two', schedules: [], error: 'not available' }))
  store.refresh()
  await tick()
  expect(store.getSnapshot().error?.message).toBe('not available')
  expect(store.getSnapshot().schedules).toBe(previous)
  fake.answer('schedule.list', () => ({ ...success, schedules: [] }))
  store.refresh()
  await tick()
  expect(store.getSnapshot()).toMatchObject({ error: null, schedules: [] })
})

it('keeps unrelated rows and logs available when one history fails or returns an error', async () => {
  const limited = { ...schedule, maxRuns: 3, status: 'completed' as const }
  const rows = [limited, { ...limited, id: 'failed' }, { ...limited, id: 'other' }, { ...schedule, id: 'active' }]
  const { fake, store } = setup(rows)
  fake.answer('schedule.logs', ({ id }) => {
    if (id === 'failed') throw createBackendError({ message: 'not available' })
    if (id === 'first') return { ...success, runs: [], error: 'refused: token=fixture123' }
    return { ...success, runs: [] }
  })
  await tick()
  const { schedules, error, logs } = store.getSnapshot()
  expect(schedules).toEqual(rows)
  expect(error).toBeNull()
  expect(logs.get('first')?.error).toBe('refused: token=••••')
  expect(logs.get('failed')?.error).toBe('not available')
  expect(logs.get('other')?.error).toBeNull()
})

it('keeps a single trailing refresh and discards a late result after reconnecting', async () => {
  const { store, fake, reads, phase } = setup()
  const old = Promise.withResolvers<Awaited<ReturnType<BackendCalls['schedule.list']>>>()
  fake.answer('schedule.list', () => old.promise)
  await tick()
  store.refresh()
  store.refresh()
  expect(reads()).toBe(1)
  phase.set('stale')
  fake.answer('schedule.list', () => ({ ...success, schedules: [schedule] }))
  phase.set('ready')
  await tick()
  old.resolve({ ...success, schedules: [] })
  await tick()
  expect(reads()).toBe(2)
  expect(store.getSnapshot().schedules).toEqual([schedule])
})

it.each(['pause', 'resume', 'delete', 'runNow'] as const)('shows and rolls back %s while locking only that row', async (method) => {
  const original: Schedule = { ...schedule, status: method === 'resume' ? 'paused' : 'active' }
  const { fake, store, reads } = setup([original])
  await tick()
  const failure = Promise.withResolvers<never>()
  fake.answer(`schedule.${method}`, () => failure.promise)
  const action = store.run({ method, args: { id: original.id } })
  const visible = store.getSnapshot().schedules
  if (method === 'delete') expect(visible).toEqual([])
  if (method === 'pause') expect(visible?.[0]?.status).toBe('paused')
  if (method === 'resume') expect(visible?.[0]?.status).toBe('active')
  if (method === 'runNow') expect(visible).toEqual([original])
  await expect(store.run({ method: 'delete', args: { id: original.id } })).resolves.toEqual({ status: 'busy' })
  failure.reject(createBackendError({ message: 'refused' }))
  await expect(action).resolves.toMatchObject({ status: 'failed', error: { message: 'refused' } })
  await tick()
  expect(store.getSnapshot().schedules).toEqual([original])
  expect(store.getSnapshot().pending.size).toBe(0)
  expect(reads()).toBe(2)
})

it('treats an error in a successful reply as a failure and sends only the edited fields', async () => {
  const { fake, store } = setup()
  await tick()
  fake.answer('schedule.update', () => ({ ...success, schedule: null, error: 'invalid' }))
  const args = { id: schedule.id, name: null }
  await expect(store.run({ method: 'update', args })).resolves.toMatchObject({ status: 'failed', error: { message: 'invalid' } })
  expect(fake.requests('schedule.update')[0]?.args).toEqual([args])
})

it('blocks actions offline and never replays an uncertain creation after reconnecting', async () => {
  const { store, fake, phase, reads } = setup()
  await tick()
  fake.answer('schedule.create', () => new Promise<never>(() => {}))
  const args = {
    prompt: 'Read', cadence: schedule.cadence, target: { type: 'new-agent' as const, config: { provider: 'claude', cwd: '/project' } },
  }
  const pending = store.run({ method: 'create', args })
  fake.losePaseo()
  phase.set('stale')
  await expect(pending).resolves.toMatchObject({ status: 'unknown' })
  expect(store.getSnapshot().online).toBe(false)
  await expect(store.run({ method: 'pause', args: { id: 'first' } })).resolves.toEqual({ status: 'offline' })
  expect(fake.requests('schedule.pause')).toHaveLength(0)
  fake.restorePaseo()
  phase.set('ready')
  await tick()
  expect(reads()).toBe(2)
  expect(fake.requests('schedule.create')).toHaveLength(1)
})
