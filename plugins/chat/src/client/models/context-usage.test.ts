import { expect, test } from 'vitest';
import { agentOf } from './chat-test-data.ts';
import { contextUsageOf, tokenText } from './context-usage.ts';

function usageOf(used: number, max = 200_000) {
  const usage = { contextWindowUsedTokens: used, contextWindowMaxTokens: max };
  return contextUsageOf(agentOf({ usage }));
}

test('按用掉的比例分三档；超过窗口的算满', () => {
  expect(usageOf(50_000)).toEqual({ used: 50_000, max: 200_000, share: 0.25, level: 'calm' });
  expect(usageOf(140_000)?.level).toBe('filling');
  expect(usageOf(180_000)?.level).toBe('full');
  expect(usageOf(250_000)?.share).toBe(1);
});

test('没报过、没说窗口多大的没有', () => {
  expect(contextUsageOf(null)).toBeNull();
  expect(contextUsageOf(agentOf({ usage: null }))).toBeNull();
  expect(contextUsageOf(agentOf({ usage: { contextWindowUsedTokens: 5 } }))).toBeNull();
  expect(usageOf(5, 0)).toBeNull();
});

test('还一点没用（0）也没有：输入框旁边不画一个看不出是什么的空圈（需求 0137）', () => {
  expect(usageOf(0)).toBeNull();
  expect(usageOf(1)?.share).toBeGreaterThan(0);
});

test('Token 数写短', () => {
  expect([850, 1200, 2000, 124_300, 1_000_000, 1_500_000].map(tokenText)).toEqual([
    '850',
    '1.2k',
    '2k',
    '124k',
    '1M',
    '1.5M',
  ]);
});
