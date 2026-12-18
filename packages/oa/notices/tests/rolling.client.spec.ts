/** The line rolling out of the bell (S11 2.5): what rolls, what shares a line, and when it goes back. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { NoticeKey, NoticeLevel } from '../src/contract.ts'
import { INFO_ROLL_MS, ROLL_BATCH_MS, RollingLine, SOURCE_QUIET_MS, type RollOffer } from '../src/client/rolling.ts'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

const key = (id: string) => `chat/${id}` as NoticeKey

function offer(id: string, level: NoticeLevel, extra: Partial<RollOffer> = {}): RollOffer {
  return { key: key(id), level, source: `session/${id}`, isRead: false, isDoNotDisturb: false, ...extra }
}

it('rolls one notice, goes back after 5 seconds, and stands still while the pointer rests on it', () => {
  const line = new RollingLine()
  line.offer(offer('a', 'info'))
  expect(line.line.getSnapshot()).toEqual({ keys: [key('a')], level: 'info' })
  vi.advanceTimersByTime(INFO_ROLL_MS - 1000)
  line.hold(true)
  vi.advanceTimersByTime(60_000)
  expect(line.line.getSnapshot()).toBeDefined()
  line.hold(false)
  vi.advanceTimersByTime(999)
  expect(line.line.getSnapshot()).toBeDefined()
  vi.advanceTimersByTime(1)
  expect(line.line.getSnapshot()).toBeUndefined()
})

it('puts notices arriving within 1.5 seconds on one line, and a later one on a line of its own', () => {
  const line = new RollingLine()
  line.offer(offer('a', 'info'))
  vi.advanceTimersByTime(ROLL_BATCH_MS - 1)
  line.offer(offer('b', 'info'))
  expect(line.line.getSnapshot()?.keys).toEqual([key('a'), key('b')])
  vi.advanceTimersByTime(1)
  line.offer(offer('c', 'info'))
  expect(line.line.getSnapshot()?.keys).toEqual([key('c')])
})

it('rolls news from one source once in 10 seconds, but every request', () => {
  const line = new RollingLine()
  line.offer(offer('a', 'info', { source: 'session/s' }))
  vi.advanceTimersByTime(INFO_ROLL_MS)
  line.offer(offer('b', 'info', { source: 'session/s' }))
  expect(line.line.getSnapshot()).toBeUndefined()
  line.offer(offer('c', 'action', { source: 'session/s' }))
  expect(line.line.getSnapshot()).toEqual({ keys: [key('c')], level: 'action' })
  vi.advanceTimersByTime(SOURCE_QUIET_MS)
  line.dismiss()
  line.offer(offer('d', 'info', { source: 'session/s' }))
  expect(line.line.getSnapshot()?.keys).toEqual([key('d')])
})

it('rolls nothing read or only recorded, and only requests while do not disturb is on', () => {
  const line = new RollingLine()
  line.offer(offer('a', 'quiet'))
  line.offer(offer('b', 'info', { isRead: true }))
  line.offer(offer('c', 'info', { isDoNotDisturb: true }))
  expect(line.line.getSnapshot()).toBeUndefined()
  line.offer(offer('d', 'action', { isDoNotDisturb: true }))
  expect(line.line.getSnapshot()).toEqual({ keys: [key('d')], level: 'action' })
})

it('keeps an amber line until it is dealt with: later news does not push it away, a later request joins it', () => {
  const line = new RollingLine()
  line.offer(offer('ask', 'action'))
  vi.advanceTimersByTime(60_000)
  line.offer(offer('news', 'info'))
  expect(line.line.getSnapshot()).toEqual({ keys: [key('ask')], level: 'action' })
  line.offer(offer('ask2', 'action'))
  expect(line.line.getSnapshot()?.keys).toEqual([key('ask'), key('ask2')])
})

it('goes back into the bell 5 seconds after the requests on it were dealt with, leaving only news', () => {
  const line = new RollingLine()
  line.offer(offer('ask', 'action'))
  line.offer(offer('news', 'info'))
  expect(line.line.getSnapshot()).toEqual({ keys: [key('ask'), key('news')], level: 'action' })
  line.prune(rolled => rolled !== key('ask'))
  expect(line.line.getSnapshot()).toEqual({ keys: [key('news')], level: 'info' })
  vi.advanceTimersByTime(INFO_ROLL_MS)
  expect(line.line.getSnapshot()).toBeUndefined()
})
