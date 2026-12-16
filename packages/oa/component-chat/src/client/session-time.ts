/**
 * When a listed Session last changed, in the Sessions panel's words (spec 3-11: 刚刚, 3 分钟, 昨天, 周二, 12-12).
 * Pure, so the rule is tested apart from the list; the copy for each kind stays in the plugin's dictionary.
 * @module
 */

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS
/** Within this many days a date is named by its weekday; older ones by month and day. */
const WEEKDAY_SPAN_DAYS = 7

/** One of the panel's time words, with what it needs filled in. */
export type SessionTime =
  | { readonly kind: 'now' }
  | { readonly kind: 'minutes'; readonly n: number }
  | { readonly kind: 'hours'; readonly n: number }
  | { readonly kind: 'yesterday' }
  /** 0 is Sunday, as `Date.getDay`. */
  | { readonly kind: 'weekday'; readonly day: number }
  | { readonly kind: 'date'; readonly month: number; readonly day: number }
  | { readonly kind: 'fullDate'; readonly year: number; readonly month: number; readonly day: number }

/** Whole calendar days between two moments in local time, so a daylight-saving day still counts as one. */
function calendarDaysBetween(earlier: number, later: number): number {
  const from = new Date(earlier)
  const to = new Date(later)
  const fromDay = Date.UTC(from.getFullYear(), from.getMonth(), from.getDate())
  const toDay = Date.UTC(to.getFullYear(), to.getMonth(), to.getDate())
  return Math.round((toDay - fromDay) / DAY_MS)
}

/**
 * Name a past moment: minutes and hours today, then yesterday, then a weekday within the week, then the date
 * (with the year once it is not this year).
 * @param at - epoch ms of the change.
 * @param now - current epoch ms.
 * @returns the time word and its parts.
 */
export function sessionTime(at: number, now: number): SessionTime {
  const elapsed = Math.max(0, now - at)
  const days = calendarDaysBetween(at, now)
  if (days <= 0) {
    if (elapsed < MINUTE_MS) return { kind: 'now' }
    if (elapsed < HOUR_MS) return { kind: 'minutes', n: Math.floor(elapsed / MINUTE_MS) }
    return { kind: 'hours', n: Math.floor(elapsed / HOUR_MS) }
  }
  const date = new Date(at)
  if (days === 1) return { kind: 'yesterday' }
  if (days < WEEKDAY_SPAN_DAYS) return { kind: 'weekday', day: date.getDay() }
  const month = date.getMonth() + 1
  const day = date.getDate()
  if (date.getFullYear() === new Date(now).getFullYear()) return { kind: 'date', month, day }
  return { kind: 'fullDate', year: date.getFullYear(), month, day }
}
