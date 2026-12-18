/**
 * How long ago something happened, as OpenAtelier names a past moment: within the minute, minutes and hours the same
 * day, yesterday, a weekday within the week, then the date. Only the rule; each caller words it in its own copy (the
 * Sessions panel 「3 分钟」 by spec 3-11, the notice center 「3 分钟前」 by S11 2.7). It lives in the shell, the plugin
 * every other OpenAtelier plugin already sits on.
 * @module @openatelier/shell/client/relative-time
 */

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS
/** Within this many days a date is named by its weekday; older ones by month and day. */
const WEEKDAY_SPAN_DAYS = 7

/** How long ago, with what its words need filled in. */
export type RelativeTime =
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
export function relativeTime(at: number, now: number): RelativeTime {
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

/**
 * Whether a moment was today: the notice center's 「今天」 and 「更早」 split by the calendar day (S11 2.7).
 * @param at - epoch ms of the moment.
 * @param now - current epoch ms.
 * @returns whether it fell on today's calendar day in local time.
 */
export function isToday(at: number, now: number): boolean {
  return calendarDaysBetween(at, now) === 0
}
