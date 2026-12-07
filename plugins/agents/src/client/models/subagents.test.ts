import type { Subagent } from '@openatelier/sdk';
import { expect, test } from 'vitest';
import { isSubagentCall, subagentNameOf, subagentRowsOf, tallyOf } from './subagents.ts';
import { toolItem } from './chat-test-data.ts';

function subagentOf(id: string, patch: Partial<Subagent> = {}): Subagent {
  return {
    id,
    parentSubagentId: null,
    provider: 'claude',
    title: id,
    description: null,
    subtitle: null,
    status: 'completed',
    createdAt: `2026-12-06T12:00:0${id.length}Z`,
    updatedAt: '2026-12-06T12:00:09Z',
    toolCallId: 'call-2',
    ...patch,
  };
}

const LIST: Subagent[] = [
  subagentOf('b', { createdAt: '2026-12-06T12:00:02Z' }),
  subagentOf('a', { createdAt: '2026-12-06T12:00:01Z' }),
  subagentOf('a1', { parentSubagentId: 'a', toolCallId: null }),
  subagentOf('other', { toolCallId: 'call-9' }),
];

test('按起它的那条工具调用归拢，顶层按先后，自己起的紧跟着并缩进一层', () => {
  expect(subagentRowsOf(['call-2'], LIST).map((row) => [row.subagent.id, row.depth])).toEqual([
    ['a', 0],
    ['a1', 1],
    ['b', 0],
  ]);
  expect(subagentRowsOf(['call-9'], LIST).map((row) => row.subagent.id)).toEqual(['other']);
});

test('上一层不在列表里的也露出来；还没订到、没起出来的是空', () => {
  const lonely = [subagentOf('x', { parentSubagentId: 'gone' })];
  expect(subagentRowsOf(['call-2'], lonely).map((row) => [row.subagent.id, row.depth])).toEqual([
    ['x', 0],
  ]);
  expect(subagentRowsOf(['call-2'], null)).toEqual([]);
  expect(subagentRowsOf(['call-3'], LIST)).toEqual([]);
});

test('父子指成一个环也不卡住', () => {
  const loop = [
    subagentOf('p', { parentSubagentId: 'q' }),
    subagentOf('q', { parentSubagentId: 'p' }),
  ];
  expect(
    subagentRowsOf(['call-2'], loop)
      .map((row) => row.subagent.id)
      .toSorted(),
  ).toEqual(['p', 'q']);
});

test('同一批的几条调用：按调用的先后排', () => {
  expect(subagentRowsOf(['call-9', 'call-2'], LIST).map((row) => row.subagent.id)).toEqual([
    'other',
    'a',
    'a1',
    'b',
  ]);
});

test('起子 agent 的那条工具调用认得出来，别的不认', () => {
  expect(isSubagentCall(toolItem(2, 'subAgent'))).toBe(true);
  expect(isSubagentCall(toolItem(3, 'read'))).toBe(false);
});

test('名字照 Paseo：有任务用任务，灰字用 CLI 给的补充说明，还没给时补上类型', () => {
  const task = { title: 'general-purpose', description: '总结 README.md' };
  expect(subagentNameOf(subagentOf('t', task))).toEqual({
    label: '总结 README.md',
    note: 'general-purpose',
  });
  const subtitle = 'general-purpose · glm-5.4 · High · 8.7k tokens';
  expect(subagentNameOf(subagentOf('t', { ...task, subtitle }))).toEqual({
    label: '总结 README.md',
    note: subtitle,
  });
  expect(subagentNameOf(subagentOf('t', { title: '查 FLIP' }))).toEqual({
    label: '查 FLIP',
    note: null,
  });
});

test('数一批：在干的、干完的、停下的', () => {
  const batch = [
    subagentOf('r', { status: 'running' }),
    subagentOf('d'),
    subagentOf('f', { status: 'failed' }),
    subagentOf('c', { status: 'canceled' }),
  ];
  expect(tallyOf(batch)).toEqual({ total: 4, running: 1, done: 1, stopped: 2 });
});
