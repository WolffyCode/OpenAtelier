import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ConnectionState } from '@deepseek-ai/dsh-client-connection/client'
import { ConnectionHostLink, FAILED_AFTER_DROP_MS, FAILED_AT_START_MS } from '../src/client/host-link.ts'

const START = 1_000_000

/** DSH's connection as the link reads it: a state the test sets, and the retries asked for. */
function fakeConnection() {
  let state: ConnectionState | undefined
  const listeners = new Set<() => void>()
  const reconnect = vi.fn()
  return {
    reconnect,
    state: {
      getSnapshot: () => state,
      subscribe: (listener: () => void) => {
        listeners.add(listener)
        return () => { listeners.delete(listener) }
      },
    },
    set(next: ConnectionState) {
      state = next
      for (const listener of listeners) listener()
    },
  }
}

beforeEach(() => {
  vi.useFakeTimers({ now: START })
})

afterEach(() => {
  vi.useRealTimers()
})

it('starts as starting, is connected once through, and reconnecting after a drop', () => {
  const connection = fakeConnection()
  const link = new ConnectionHostLink(connection)
  expect(link.status.getSnapshot()).toEqual({ state: 'starting', since: START })
  connection.set('connecting')
  expect(link.status.getSnapshot()).toEqual({ state: 'starting', since: START })
  vi.advanceTimersByTime(500)
  connection.set('connected')
  expect(link.status.getSnapshot()).toEqual({ state: 'connected', since: START + 500 })
  vi.advanceTimersByTime(500)
  connection.set('connecting')
  expect(link.status.getSnapshot()).toEqual({ state: 'reconnecting', since: START + 1000 })
  link.dispose()
})

it('keeps the owner\'s two limits: 60 seconds for a start, 2 minutes after a drop', () => {
  expect(FAILED_AT_START_MS).toBe(60_000)
  expect(FAILED_AFTER_DROP_MS).toBe(120_000)
})

it('fails a start that has not got through in 60 seconds', () => {
  const connection = fakeConnection()
  const link = new ConnectionHostLink(connection)
  connection.set('connecting')
  vi.advanceTimersByTime(FAILED_AT_START_MS - 1)
  expect(link.status.getSnapshot().state).toBe('starting')
  vi.advanceTimersByTime(1)
  expect(link.status.getSnapshot()).toEqual({ state: 'failed', since: START + FAILED_AT_START_MS })
  link.dispose()
})

it('fails a dropped link after 2 minutes, not 60 seconds, stays failed while DSH keeps trying, and recovers when through', () => {
  const connection = fakeConnection()
  const link = new ConnectionHostLink(connection)
  const changes = vi.fn()
  link.status.subscribe(changes)
  connection.set('connected')
  connection.set('connecting')
  vi.advanceTimersByTime(FAILED_AT_START_MS)
  expect(link.status.getSnapshot().state).toBe('reconnecting')
  vi.advanceTimersByTime(FAILED_AFTER_DROP_MS - FAILED_AT_START_MS - 1)
  expect(link.status.getSnapshot().state).toBe('reconnecting')
  vi.advanceTimersByTime(1)
  expect(link.status.getSnapshot()).toEqual({ state: 'failed', since: START + FAILED_AFTER_DROP_MS })
  connection.set('connecting')
  expect(link.status.getSnapshot().state).toBe('failed')
  connection.set('connected')
  expect(link.status.getSnapshot().state).toBe('connected')
  expect(changes).toHaveBeenCalledTimes(4)
  link.dispose()
})

it('counts a drop from its own start: time connected before it does not count', () => {
  const connection = fakeConnection()
  const link = new ConnectionHostLink(connection)
  connection.set('connected')
  vi.advanceTimersByTime(FAILED_AFTER_DROP_MS * 3)
  connection.set('connecting')
  vi.advanceTimersByTime(FAILED_AFTER_DROP_MS - 1)
  expect(link.status.getSnapshot().state).toBe('reconnecting')
  vi.advanceTimersByTime(1)
  expect(link.status.getSnapshot().state).toBe('failed')
  link.dispose()
})

it('shows offline while the browser is offline, and counts towards failed only once it is back', () => {
  const connection = fakeConnection()
  const link = new ConnectionHostLink(connection)
  connection.set('connected')
  connection.set('disconnected')
  vi.advanceTimersByTime(FAILED_AFTER_DROP_MS * 2)
  expect(link.status.getSnapshot().state).toBe('offline')
  connection.set('connecting')
  expect(link.status.getSnapshot().state).toBe('reconnecting')
  vi.advanceTimersByTime(FAILED_AFTER_DROP_MS)
  expect(link.status.getSnapshot().state).toBe('failed')
  link.dispose()
})

it('retries now on reconnect, and a start that failed counts its 60 seconds again', () => {
  const connection = fakeConnection()
  const link = new ConnectionHostLink(connection)
  vi.advanceTimersByTime(FAILED_AT_START_MS)
  link.reconnect()
  expect(connection.reconnect).toHaveBeenCalledOnce()
  expect(link.status.getSnapshot().state).toBe('starting')
  vi.advanceTimersByTime(FAILED_AT_START_MS - 1)
  expect(link.status.getSnapshot().state).toBe('starting')
  vi.advanceTimersByTime(1)
  expect(link.status.getSnapshot().state).toBe('failed')
  link.dispose()
  vi.advanceTimersByTime(FAILED_AFTER_DROP_MS)
  expect(vi.getTimerCount()).toBe(0)
})

it('retries now on reconnect, and a dropped link that failed counts its 2 minutes again', () => {
  const connection = fakeConnection()
  const link = new ConnectionHostLink(connection)
  connection.set('connected')
  connection.set('connecting')
  vi.advanceTimersByTime(FAILED_AFTER_DROP_MS)
  link.reconnect()
  expect(connection.reconnect).toHaveBeenCalledOnce()
  expect(link.status.getSnapshot().state).toBe('reconnecting')
  vi.advanceTimersByTime(FAILED_AFTER_DROP_MS - 1)
  expect(link.status.getSnapshot().state).toBe('reconnecting')
  vi.advanceTimersByTime(1)
  expect(link.status.getSnapshot().state).toBe('failed')
  link.dispose()
})
