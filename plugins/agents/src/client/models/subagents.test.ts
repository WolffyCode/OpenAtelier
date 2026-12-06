import type { Subagent } from '@openatelier/sdk';
import { expect, test } from 'vitest';
import { subagentCallIdOf, subagentRowsOf } from './subagents.ts';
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
  expect(subagentRowsOf('call-2', LIST).map((row) => [row.subagent.id, row.depth])).toEqual([
    ['a', 0],
    ['a1', 1],
    ['b', 0],
  ]);
  expect(subagentRowsOf('call-9', LIST).map((row) => row.subagent.id)).toEqual(['other']);
});

test('上一层不在列表里的也露出来；还没订到、没起出来的是空', () => {
  const lonely = [subagentOf('x', { parentSubagentId: 'gone' })];
  expect(subagentRowsOf('call-2', lonely).map((row) => [row.subagent.id, row.depth])).toEqual([
    ['x', 0],
  ]);
  expect(subagentRowsOf('call-2', null)).toEqual([]);
  expect(subagentRowsOf('call-3', LIST)).toEqual([]);
});

test('父子指成一个环也不卡住', () => {
  const loop = [
    subagentOf('p', { parentSubagentId: 'q' }),
    subagentOf('q', { parentSubagentId: 'p' }),
  ];
  expect(
    subagentRowsOf('call-2', loop)
      .map((row) => row.subagent.id)
      .toSorted(),
  ).toEqual(['p', 'q']);
});

test('起子 agent 的那条工具调用认得出来，别的不认', () => {
  expect(subagentCallIdOf(toolItem(2, 'subAgent'))).toBe('call-2');
  expect(subagentCallIdOf(toolItem(3, 'read'))).toBeNull();
});
