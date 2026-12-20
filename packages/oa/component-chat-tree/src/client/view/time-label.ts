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
 * @param context - the archive spells out how long ago a numbered interval was.
 * @returns 「刚刚」, 「3 分钟」, 「2 小时」, 「昨天」 or 「4 天」 in the current language.
 */
export function timeLabel(at: number, now: number, t: TranslateNS<'oaChatTree'>, context: 'row' | 'archive' | 'detail' = 'row'): string {
  const elapsed = now - at
  if (elapsed < MINUTE_MS) return context === 'archive' ? t('archive.now') : t('time.now')
  if (elapsed >= DAY_MS && elapsed < YESTERDAY_LIMIT_MS) return context === 'archive' ? t('archive.yesterday') : t('time.yesterday')
  let time: string
  if (elapsed < HOUR_MS) time = t('time.minutes', { count: Math.floor(elapsed / MINUTE_MS) })
  else if (elapsed < DAY_MS) time = t('time.hours', { count: Math.floor(elapsed / HOUR_MS) })
  else time = t('time.days', { count: Math.floor(elapsed / DAY_MS) })
  if (context === 'detail') return t('child.ago', { time })
  return context === 'archive' ? t('archive.elapsed', { time }) : time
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
 * A moment on the clock, as the detail card and the project tip write it: 「今天 10:12」, 「昨天 18:40」, 「12-03 09:05」.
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
