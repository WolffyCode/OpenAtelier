import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ConnectionState } from '@deepseek-ai/dsh-client-connection/client'
import { ConnectionHostLink, FAILED_AFTER_MS } from '../src/client/host-link.ts'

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

it('fails after 30 seconds without a connection, stays failed while DSH keeps trying, and recovers when through', () => {
  const connection = fakeConnection()
  const link = new ConnectionHostLink(connection)
  const changes = vi.fn()
  link.status.subscribe(changes)
  connection.set('connected')
  connection.set('connecting')
  vi.advanceTimersByTime(FAILED_AFTER_MS - 1)
  expect(link.status.getSnapshot().state).toBe('reconnecting')
  vi.advanceTimersByTime(1)
  expect(link.status.getSnapshot()).toEqual({ state: 'failed', since: START + FAILED_AFTER_MS })
  connection.set('connecting')
  expect(link.status.getSnapshot().state).toBe('failed')
  connection.set('connected')
  expect(link.status.getSnapshot().state).toBe('connected')
  expect(changes).toHaveBeenCalledTimes(4)
  link.dispose()
})

it('counts a start that never gets through as failed too', () => {
  const link = new ConnectionHostLink(fakeConnection())
  vi.advanceTimersByTime(FAILED_AFTER_MS)
  expect(link.status.getSnapshot().state).toBe('failed')
  link.dispose()
})

it('shows offline while the browser is offline, and counts towards failed only once it is back', () => {
  const connection = fakeConnection()
  const link = new ConnectionHostLink(connection)
  connection.set('connected')
  connection.set('disconnected')
  vi.advanceTimersByTime(FAILED_AFTER_MS * 2)
  expect(link.status.getSnapshot().state).toBe('offline')
  connection.set('connecting')
  expect(link.status.getSnapshot().state).toBe('reconnecting')
  vi.advanceTimersByTime(FAILED_AFTER_MS)
  expect(link.status.getSnapshot().state).toBe('failed')
  link.dispose()
})

it('retries now on reconnect, and a failed link counts its 30 seconds again', () => {
  const connection = fakeConnection()
  const link = new ConnectionHostLink(connection)
  vi.advanceTimersByTime(FAILED_AFTER_MS)
  link.reconnect()
  expect(connection.reconnect).toHaveBeenCalledOnce()
  expect(link.status.getSnapshot().state).toBe('starting')
  vi.advanceTimersByTime(FAILED_AFTER_MS - 1)
  expect(link.status.getSnapshot().state).toBe('starting')
  vi.advanceTimersByTime(1)
  expect(link.status.getSnapshot().state).toBe('failed')
  link.dispose()
  vi.advanceTimersByTime(FAILED_AFTER_MS)
  expect(vi.getTimerCount()).toBe(0)
})
