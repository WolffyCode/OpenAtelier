/** A past moment is named as the frozen spec 3-11 does: 刚刚, N 分钟, N 小时, 昨天, 周几, MM-DD (S11 2.7 adds 「前」). */
import { expect, it } from 'vitest'
import { isToday, relativeTime } from '../src/relative-time.ts'

// Wednesday 2026-12-16 15:30 local time.
const now = new Date(2026, 11, 16, 15, 30).getTime()
const at = (month: number, day: number, hour = 12, minute = 0, year = 2026) => new Date(year, month - 1, day, hour, minute).getTime()

it('says now within the minute and counts minutes, then hours, the same day', () => {
  expect(relativeTime(now - 30_000, now)).toEqual({ kind: 'now' })
  expect(relativeTime(at(12, 16, 15, 27), now)).toEqual({ kind: 'minutes', n: 3 })
  expect(relativeTime(at(12, 16, 9, 10), now)).toEqual({ kind: 'hours', n: 6 })
  expect(relativeTime(at(12, 16, 0, 5), now)).toEqual({ kind: 'hours', n: 15 })
})

it('names the previous calendar day yesterday even when it was minutes ago', () => {
  const justAfterMidnight = new Date(2026, 11, 17, 0, 10).getTime()
  expect(relativeTime(at(12, 16, 23, 55), justAfterMidnight)).toEqual({ kind: 'yesterday' })
  expect(relativeTime(at(12, 15, 8), now)).toEqual({ kind: 'yesterday' })
})

it('names a weekday within the week and a month and day after that', () => {
  // Tuesday 2026-12-15 is yesterday; Monday 12-14 and Thursday 12-10 are weekdays; Wednesday 12-09 is a week ago.
  expect(relativeTime(at(12, 14), now)).toEqual({ kind: 'weekday', day: 1 })
  expect(relativeTime(at(12, 10), now)).toEqual({ kind: 'weekday', day: 4 })
  expect(relativeTime(at(12, 9), now)).toEqual({ kind: 'date', month: 12, day: 9 })
  expect(relativeTime(at(3, 2), now)).toEqual({ kind: 'date', month: 3, day: 2 })
})

it('adds the year once the date is in another year', () => {
  expect(relativeTime(at(12, 30, 12, 0, 2025), now)).toEqual({ kind: 'fullDate', year: 2025, month: 12, day: 30 })
})

it('treats a clock that runs behind as now', () => {
  expect(relativeTime(now + 5_000, now)).toEqual({ kind: 'now' })
})

it('counts today by the calendar day, not by 24 hours', () => {
  const justAfterMidnight = new Date(2026, 11, 17, 0, 10).getTime()
  expect(isToday(at(12, 16, 0, 5), now)).toBe(true)
  expect(isToday(at(12, 16, 23, 55), justAfterMidnight)).toBe(false)
})
