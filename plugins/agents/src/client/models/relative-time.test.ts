import { describe, expect, test } from 'vitest';
import { relativeTimeOf } from './relative-time.ts';

const NOW_MS = Date.parse('2026-12-05T12:00:00Z');

function ago(milliseconds: number): string {
  return new Date(NOW_MS - milliseconds).toISOString();
}

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

describe('行尾的时间', () => {
  test('不到一分钟、或者在将来，是刚刚', () => {
    expect(relativeTimeOf(ago(59 * SECOND_MS), NOW_MS)).toEqual({ unit: 'justNow' });
    expect(relativeTimeOf(ago(-MINUTE_MS), NOW_MS)).toEqual({ unit: 'justNow' });
  });

  test('分钟、小时往下取整，一天到两天之间是昨天，再往前按天', () => {
    expect(relativeTimeOf(ago(2 * MINUTE_MS + 59 * SECOND_MS), NOW_MS)).toEqual({
      unit: 'minutes',
      count: 2,
    });
    expect(relativeTimeOf(ago(5 * HOUR_MS + 59 * MINUTE_MS), NOW_MS)).toEqual({
      unit: 'hours',
      count: 5,
    });
    expect(relativeTimeOf(ago(DAY_MS + HOUR_MS), NOW_MS)).toEqual({ unit: 'yesterday' });
    expect(relativeTimeOf(ago(3 * DAY_MS + HOUR_MS), NOW_MS)).toEqual({ unit: 'days', count: 3 });
  });
});
