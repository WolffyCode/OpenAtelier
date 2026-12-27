/** Full queue snapshots and isolated watch failures. */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { createFakeBackend } from '@openatelier/backend-client/testing'
import type { AgentQueueItem } from '@openatelier/backend-contract'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Connection } from '../src/client/connection.ts'
import { QueueWatches } from '../src/client/queue/watch.ts'

const item: AgentQueueItem = {
  id: 'one', seq: 1, state: 'queued', text: 'first', enqueuedAt: '2026-01-01T00:00:00Z', held: true, sender: { kind: 'user' },
}
const snapshot = { items: [item], held: true }

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

function setup() {
  const fake = createFakeBackend()
  const connection = createSnapshotStore<Connection>({ state: 'online' })
  const queues = new QueueWatches(fake.backend.host(fake.hostId).queue, connection)
  fake.answerWatch('queue.watch', () => snapshot)
  return { queues, connection, fake }
}

it('shares a watch and actions between readers and replaces rather than merges the list on each update', async () => {
  const { fake, queues } = setup()
  const a = queues.acquire('a')
  const other = queues.acquire('a')
  const b = queues.acquire('b')
  await vi.advanceTimersByTimeAsync(0)
  expect(fake.watches('queue.watch').map(watch => watch.args)).toEqual([['a'], ['b']])
  expect(other.actions).toBe(a.actions)
  expect(a.actions.view(new Set()).paused).toBe(true)
  a.release()
  a.release()
  const first = fake.watches('queue.watch')[0]
  expect(first?.isOpen).toBe(true)
  first?.update({ held: false, items: [] })
  await vi.advanceTimersByTimeAsync(0)
  expect(other.actions.view(new Set())).toEqual({ rows: [], paused: false })
  expect(b.current.getSnapshot().snapshot).toEqual(snapshot)
  other.release()
  expect(first?.isOpen).toBe(false)
  b.release()
})

it('retains the last list after a read error and waits for connectivity before reading again', async () => {
  const { fake, queues, connection } = setup()
  const reader = queues.acquire('a')
  await vi.advanceTimersByTimeAsync(0)
  const error = Object.assign(new Error('read failed'), { userMessage: 'token=example1234' })
  fake.watches('queue.watch')[0]?.fail(error)
  await vi.advanceTimersByTimeAsync(0)
  expect(reader.current.getSnapshot()).toEqual({ snapshot, stale: true, words: 'token=••••' })
  connection.set({ state: 'reconnecting' })
  await vi.advanceTimersByTimeAsync(30_000)
  expect(fake.watches('queue.watch')).toHaveLength(1)
  expect(reader.actions.view(new Set()).rows[0]?.item).toEqual(item)
  fake.answerWatch('queue.watch', () => ({ items: [], held: false }))
  connection.set({ state: 'online' })
  await vi.advanceTimersByTimeAsync(0)
  expect(fake.watches('queue.watch')).toHaveLength(2)
  expect(reader.current.getSnapshot()).toEqual({ snapshot: { items: [], held: false }, stale: false })
  reader.release()
})

it('backs off even if only the queue stream dies and the host remains online', async () => {
  const { fake, queues } = setup()
  const reader = queues.acquire('a')
  await vi.advanceTimersByTimeAsync(0)
  for (const [index, delay] of [250, 500, 1000].entries()) {
    fake.watches('queue.watch')[index]?.fail(new Error('lost'))
    await vi.advanceTimersByTimeAsync(delay - 1)
    expect(fake.watches('queue.watch')).toHaveLength(index + 1)
    await vi.advanceTimersByTimeAsync(1)
    expect(fake.watches('queue.watch')).toHaveLength(index + 2)
  }
  fake.loseBackend()
  await vi.advanceTimersByTimeAsync(0)
  reader.release()
  await vi.advanceTimersByTimeAsync(30_000)
  expect(fake.watches('queue.watch')).toHaveLength(4)
  expect(vi.getTimerCount()).toBe(0)
})
