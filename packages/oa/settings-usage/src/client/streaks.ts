/** How often something was used, out of the numbers of each day. @module */
import type { UsageReport } from '../types.ts'

/** How often something was used in the last year, in days. */
export interface Streaks {
  readonly used: number
  /** The most days in a row. */
  readonly longest: number
  /** The days in a row up to now. */
  readonly running: number
}

const YEAR_DAYS = 365

/**
 * Count the days with use.
 * @param days - the tokens of each day up to today.
 * @returns how many there are and how many in a row.
 */
export function streaksOf({ tokens }: Pick<UsageReport['days'], 'tokens'>): Streaks {
  const year = tokens.slice(-YEAR_DAYS)
  let longest = 0
  let streak = 0
  for (const day of year) {
    streak = day > 0 ? streak + 1 : 0
    longest = Math.max(longest, streak)
  }
  // Today is not over, so it does not break a streak.
  const untilNow = tokens.at(-1) === 0 ? tokens.slice(0, -1) : tokens
  return { used: year.filter(day => day > 0).length, longest, running: untilNow.length - 1 - untilNow.findLastIndex(day => day === 0) }
}
