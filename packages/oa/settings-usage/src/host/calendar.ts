/** Days as the Host's own time zone has them. A day is a number, so that adding some never meets a change of the clock. */
import type { Clock, Day, UsageRange } from '../types.ts'
import { quarterMs } from './ledger.ts'

const dayMs = 24 * 60 * 60 * 1000
/** 1970-01-01 was a Thursday. */
const mondayShift = 3

/** @param at A time.
 * @returns The day it is on this Host.
 */
export function dayOf(at: Date): Day {
  return Date.UTC(at.getFullYear(), at.getMonth(), at.getDate()) / dayMs
}

/** @param at A time.
 * @returns What the clock of this Host shows then.
 */
export function clockOf(at: Date): Clock {
  return Date.UTC(at.getFullYear(), at.getMonth(), at.getDate(), at.getHours(), at.getMinutes())
}

/** @param day A day.
 * @returns How many days it is after a Monday.
 */
export function weekdayOf(day: Day): number {
  return (day + mondayShift) % 7
}

/** @param day A day.
 * @returns The first day of its month.
 */
export function monthStart(day: Day): Day {
  const date = new Date(day * dayMs)
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1) / dayMs
}

/** Tells the day and hour of quarters of an hour, each looked up once. */
export class Quarters {
  private readonly known = new Map<number, number>()

  /** @param quarter Quarters of an hour since the Unix epoch.
   * @returns Hours since the day 1970-01-01, by the clock of this Host.
   */
  hourOf(quarter: number): number {
    const before = this.known.get(quarter)
    if (before !== undefined) return before
    const at = new Date(quarter * quarterMs)
    const hour = dayOf(at) * 24 + at.getHours()
    this.known.set(quarter, hour)
    return hour
  }
}

/** @param range What the page asks for.
 * @param today Today.
 * @param since The first day with a call.
 * @returns The first and the last day of it.
 */
export function daysIn(range: UsageRange, today: Day, since: Day): { readonly from: Day; readonly to: Day } {
  // Days before the first call are days without use, and are shown as such.
  if (typeof range === 'object') return { from: Math.min(range.from, today), to: Math.min(range.to, today) }
  const lengths = { today: 1, week: 7, month: 30, all: today - since + 1 }
  return { from: today - lengths[range] + 1, to: today }
}
