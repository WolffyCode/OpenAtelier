import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ConnectionRetry, ConnectionState } from '@deepseek-ai/dsh-client-connection/client'
import { FAILED_AFTER_DROP_MS, FAILED_AT_START_MS } from '../src/contract.ts'
import { ConnectionHostLink } from '../src/client/host-link.ts'

const START = 1_000_000

/** DSH's connection as the link reads it: a state the test sets, and the retries asked for. */
function fakeConnection() {
  let state: ConnectionState | undefined
  let retry: ConnectionRetry | undefined
  const listeners = new Set<() => void>()
  const reconnect = vi.fn()
  const source = <T>(read: () => T) => ({
    getSnapshot: read,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  })
  return {
    reconnect,
    state: source(() => state),
    retry: source(() => retry),
    set(next: ConnectionState) {
      state = next
      for (const listener of [...listeners]) listener()
    },
    schedule(next: ConnectionRetry | undefined) {
      retry = next
      for (const listener of [...listeners]) listener()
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

it('says which attempt comes next and when while it waits, keeping when the wait began, and clears it once through', () => {
  const connection = fakeConnection()
  const link = new ConnectionHostLink(connection)
  connection.set('connected')
  vi.advanceTimersByTime(1000)
  connection.set('connecting')
  connection.schedule({ attempt: 1, nextAt: START + 1700 })
  expect(link.status.getSnapshot()).toEqual({ state: 'reconnecting', since: START + 1000, attempt: 1, nextAt: START + 1700 })
  vi.advanceTimersByTime(700)
  connection.schedule({ attempt: 2, nextAt: START + 3500 })
  expect(link.status.getSnapshot()).toEqual({ state: 'reconnecting', since: START + 1000, attempt: 2, nextAt: START + 3500 })
  connection.schedule(undefined)
  connection.set('connected')
  expect(link.status.getSnapshot()).toEqual({ state: 'connected', since: START + 1700 })
  link.dispose()
})

it('offers restarting the backend only where the application gave a way', () => {
  const restart = vi.fn()
  expect(new ConnectionHostLink(fakeConnection(), restart).restart).toBe(restart)
  expect(new ConnectionHostLink(fakeConnection()).restart).toBeUndefined()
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
  expect(link.status.getSnapshot()).toEqual({ state: 'failed', since: START + FAILED_AT_START_MS, atStart: true })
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
  expect(link.status.getSnapshot()).toEqual({ state: 'failed', since: START + FAILED_AFTER_DROP_MS, atStart: false })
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

it('counts a browser that says it is offline as not connected, at start and after a drop', () => {
  const starting = fakeConnection()
  const startLink = new ConnectionHostLink(starting)
  starting.set('disconnected')
  expect(startLink.status.getSnapshot().state).toBe('starting')
  vi.advanceTimersByTime(FAILED_AT_START_MS)
  expect(startLink.status.getSnapshot()).toMatchObject({ state: 'failed', atStart: true })
  startLink.dispose()
  const dropped = fakeConnection()
  const dropLink = new ConnectionHostLink(dropped)
  dropped.set('connected')
  dropped.set('disconnected')
  expect(dropLink.status.getSnapshot().state).toBe('reconnecting')
  vi.advanceTimersByTime(FAILED_AFTER_DROP_MS / 2)
  dropped.set('connecting')
  expect(dropLink.status.getSnapshot().state).toBe('reconnecting')
  vi.advanceTimersByTime(FAILED_AFTER_DROP_MS / 2)
  expect(dropLink.status.getSnapshot()).toMatchObject({ state: 'failed', atStart: false })
  dropLink.dispose()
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
