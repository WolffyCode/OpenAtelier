// 一个时间离现在多久，按档写（agent对话树的行尾时间定的，0087 挪进 sdk 给目录树「最近打开」共用）
/** 行尾的时间写成哪一档：刚刚、N 分钟、N 小时、昨天、N 天。 */
export type RelativeTime =
  | { readonly unit: 'justNow' }
  | { readonly unit: 'minutes' | 'hours' | 'days'; readonly count: number }
  | { readonly unit: 'yesterday' };

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const YESTERDAY_LIMIT_MS = DAY_MS + DAY_MS;

/** `time` 离 `nowMs` 多久，按档取整；时钟不准、`time` 在将来时也算刚刚。 */
export function relativeTimeOf(time: string, nowMs: number): RelativeTime {
  const elapsedMs = nowMs - Date.parse(time);
  if (elapsedMs < MINUTE_MS) {
    return { unit: 'justNow' };
  }
  if (elapsedMs < HOUR_MS) {
    return { unit: 'minutes', count: Math.floor(elapsedMs / MINUTE_MS) };
  }
  if (elapsedMs < DAY_MS) {
    return { unit: 'hours', count: Math.floor(elapsedMs / HOUR_MS) };
  }
  if (elapsedMs < YESTERDAY_LIMIT_MS) {
    return { unit: 'yesterday' };
  }
  return { unit: 'days', count: Math.floor(elapsedMs / DAY_MS) };
}
