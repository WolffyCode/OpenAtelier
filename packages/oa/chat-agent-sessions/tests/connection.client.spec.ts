/** Both sides of a connection and the lifetime of each watch. */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { createFakeBackend } from '@openatelier/backend-client/testing'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { watchConnection } from '../src/client/connection.ts'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

function setup(state = 'connected') {
  const fake = createFakeBackend()
  const local = createSnapshotStore({ state })
  const connection = watchConnection(local, fake.backend.host(fake.hostId).kernel)
  return { local, fake, ...connection }
}

it('requires both connections and preserves the offline reason and log', async () => {
  const { local, fake, status, dispose } = setup('connecting')
  expect(status.getSnapshot().state).toBe('reconnecting')
  expect(fake.watches('kernel.watch')).toHaveLength(0)
  local.set({ state: 'connected' })
  await vi.advanceTimersByTimeAsync(0)
  expect(status.getSnapshot().state).toBe('online')
  fake.losePaseo()
  await vi.advanceTimersByTimeAsync(0)
  expect(status.getSnapshot().state).toBe('reconnecting')
  fake.restorePaseo()
  await vi.advanceTimersByTimeAsync(0)
  expect(status.getSnapshot().state).toBe('online')
  const failure = { state: 'offline', reason: 'identity', logTail: ['wrong owner'] } as const
  fake.goOffline(failure)
  await vi.advanceTimersByTimeAsync(0)
  expect(status.getSnapshot()).toEqual(failure)
  local.set({ state: 'disconnected' })
  expect(status.getSnapshot().state).toBe('reconnecting')
  expect(fake.watches('kernel.watch')[0]?.isOpen).toBe(false)
  dispose()
})

it('waits longer after repeated failures even when a fresh snapshot arrived each time', async () => {
  const { fake, status, dispose } = setup()
  await vi.advanceTimersByTimeAsync(0)
  for (const [index, delay] of [250, 500, 1000, 2000, 4000, 8000, 8000].entries()) {
    fake.loseBackend()
    await vi.advanceTimersByTimeAsync(delay - 1)
    expect(status.getSnapshot().state).toBe('reconnecting')
    expect(fake.watches('kernel.watch')).toHaveLength(index + 1)
    await vi.advanceTimersByTimeAsync(1)
    expect(status.getSnapshot().state).toBe('online')
  }
  await vi.advanceTimersByTimeAsync(5_000)
  fake.loseBackend()
  await vi.advanceTimersByTimeAsync(250)
  expect(status.getSnapshot().state).toBe('online')
  dispose()
  expect(fake.watches('kernel.watch').some(watch => watch.isOpen)).toBe(false)
})

it('cancels scheduled retries on link loss or disposal and ignores stale updates', async () => {
  const { local, fake, status, dispose } = setup()
  local.set({ state: 'lost' })
  await vi.advanceTimersByTimeAsync(10_000)
  expect(status.getSnapshot().state).toBe('reconnecting')
  expect(fake.watches('kernel.watch')).toHaveLength(1)
  local.set({ state: 'connected' })
  await vi.advanceTimersByTimeAsync(0)
  expect(status.getSnapshot().state).toBe('online')
  fake.loseBackend()
  await vi.advanceTimersByTimeAsync(0)
  dispose()
  await vi.advanceTimersByTimeAsync(10_000)
  expect(fake.watches('kernel.watch')).toHaveLength(2)
  expect(vi.getTimerCount()).toBe(0)
})
