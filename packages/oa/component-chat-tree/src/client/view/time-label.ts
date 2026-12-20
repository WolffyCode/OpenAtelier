/**
 * How long ago something was, in v1's buckets: 刚刚, N 分钟, N 小时, 昨天, N 天 (v1's
 * packages/sdk/src/relative-time.ts). The DSH buckets go on to months and years, which v1's rows never say.
 * @module
 */
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'

const MINUTE_MS = 60_000
const HOUR_MS = 3_600_000
const DAY_MS = 86_400_000
const YESTERDAY_LIMIT_MS = DAY_MS + DAY_MS

/**
 * The words at a row's end for a moment.
 * @param at - epoch ms of the moment; one in the future (a clock off) reads as now.
 * @param now - epoch ms now.
 * @param t - the tab's dictionary.
 * @returns 「刚刚」, 「3 分钟」, 「2 小时」, 「昨天」 or 「4 天」 in the current language.
 */
export function timeLabel(at: number, now: number, t: TranslateNS<'oaChatTree'>): string {
  const elapsed = now - at
  if (elapsed < MINUTE_MS) return t('time.now')
  if (elapsed < HOUR_MS) return t('time.minutes', { count: Math.floor(elapsed / MINUTE_MS) })
  if (elapsed < DAY_MS) return t('time.hours', { count: Math.floor(elapsed / HOUR_MS) })
  if (elapsed < YESTERDAY_LIMIT_MS) return t('time.yesterday')
  return t('time.days', { count: Math.floor(elapsed / DAY_MS) })
}

/**
 * The same moment as the detail card says it: 「3 分钟前」, but 「刚刚」 and 「昨天」 alone.
 * @param at - epoch ms of the moment.
 * @param now - epoch ms now.
 * @param t - the tab's dictionary.
 * @returns the words.
 */
export function agoLabel(at: number, now: number, t: TranslateNS<'oaChatTree'>): string {
  const elapsed = now - at
  const isBare = elapsed < MINUTE_MS || (elapsed >= DAY_MS && elapsed < YESTERDAY_LIMIT_MS)
  const label = timeLabel(at, now, t)
  return isBare ? label : t('time.ago', { time: label })
}

/** Two digits, as a clock writes hours and minutes. */
function twoDigits(value: number): string {
  return String(value).padStart(2, '0')
}

/** The start of the local day a moment falls in. */
function dayStart(at: number): number {
  const date = new Date(at)
  date.setHours(0, 0, 0, 0)
  return date.getTime()
}

/**
 * A moment on the clock, as the detail card and the project tip write it: 「今天 10:12」, 「昨天 18:40」, 「12月3日 09:05」.
 * Written through the dictionary, not `toLocaleString`, which would follow the browser's language instead of the app's.
 * @param at - epoch ms of the moment.
 * @param now - epoch ms now.
 * @param t - the tab's dictionary.
 * @returns the words.
 */
export function clockLabel(at: number, now: number, t: TranslateNS<'oaChatTree'>): string {
  const date = new Date(at)
  const time = `${twoDigits(date.getHours())}:${twoDigits(date.getMinutes())}`
  const today = dayStart(now)
  if (at >= today) return t('clock.today', { time })
  if (at >= today - DAY_MS) return t('clock.yesterday', { time })
  return t('clock.date', { month: twoDigits(date.getMonth() + 1), day: twoDigits(date.getDate()), time })
}
