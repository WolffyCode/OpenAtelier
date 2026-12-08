import { describe, expect, test } from 'vitest';
import { activityOf, durationPartsOf, engineDurationMs } from './chat-activity.ts';
import { localItem, reasoningItem, replyItem, toolItem, userItem } from './chat-test-data.ts';

describe('此刻在做什么', () => {
  test('有请求等着就是在等你，不管最后一条是什么', () => {
    expect(activityOf(replyItem(1), true)).toBe('waiting');
  });

  test('刚发出去是在开始；想、写回复各认各的', () => {
    expect(activityOf(undefined, false)).toBe('starting');
    expect(activityOf(localItem('你好'), false)).toBe('starting');
    expect(activityOf(userItem(1), false)).toBe('starting');
    expect(activityOf(reasoningItem(2), false)).toBe('thinking');
    expect(activityOf(replyItem(3), false)).toBe('replying');
  });

  test('工具在跑看是哪一类；跑完了还没下文是在想下一步', () => {
    expect(activityOf(toolItem(1, 'read', 'running'), false)).toBe('reading');
    expect(activityOf(toolItem(1, 'shell', 'running'), false)).toBe('running');
    expect(activityOf(toolItem(1, 'unknown', 'running'), false)).toBe('working');
    expect(activityOf(toolItem(1, 'read'), false)).toBe('thinking');
  });
});

test('用时：不到一分钟写秒，到一分钟写分和秒，到一小时不写秒', () => {
  expect(durationPartsOf(-5)).toEqual({ unit: 'seconds', seconds: 0 });
  expect(durationPartsOf(38_400)).toEqual({ unit: 'seconds', seconds: 38 });
  expect(durationPartsOf(65_000)).toEqual({ unit: 'minutes', minutes: 1, seconds: 5 });
  expect(durationPartsOf(3_725_000)).toEqual({ unit: 'hours', hours: 1, minutes: 2 });
});

test('引擎写的用时换成毫秒；认不出的不猜', () => {
  const values = ['<0.1s', '12.3s', '1m 05s', '1h 02m', '', '很久'];
  expect(values.map(engineDurationMs)).toEqual([100, 12_300, 65_000, 3_720_000, null, null]);
});
