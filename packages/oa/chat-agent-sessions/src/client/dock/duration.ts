/** How long something has taken, in words. */
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'

const SECOND = 1000
const MINUTE = 60
const HOUR = 3600

/**
 * Say a time in whole seconds, at least one.
 * @param ms - the time in milliseconds.
 * @param t - copy of the pills.
 * @returns such as `1 分 53 秒`.
 */
export function durationWords(ms: number, t: TranslateNS<'oaPills'>): string {
  const total = Math.max(1, Math.floor(ms / SECOND))
  const parts = { hours: Math.floor(total / HOUR), minutes: Math.floor(total % HOUR / MINUTE), seconds: total % MINUTE }
  if (parts.hours > 0) return t('duration.hours', parts)
  return parts.minutes > 0 ? t('duration.minutes', parts) : t('duration.seconds', parts)
}
