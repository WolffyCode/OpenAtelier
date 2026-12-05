import { describe, expect, test } from 'vitest';
import type { EngineItem } from './engine-shapes.ts';
import { TimelineProjection, type EngineRow } from './projection.ts';

// 用例对照内部引擎 0.19.1 的 timeline-projection.test.ts 里同名场景：实时一行行合出来的，要跟它投影出来的一样
function row(seq: number, item: EngineItem, turnId = 't1'): EngineRow {
  return {
    item,
    provider: 'claude',
    turnId,
    timestamp: `2026-12-04T00:00:0${seq}.000Z`,
    seqStart: seq,
    seqEnd: seq,
  };
}

function project(rows: readonly EngineRow[]) {
  const projection = new TimelineProjection();
  for (const each of rows) {
    projection.append(each);
  }
  return projection.list();
}

const assistant = (text: string, messageId?: string): EngineItem =>
  messageId === undefined
    ? { type: 'assistant_message', text }
    : { type: 'assistant_message', text, messageId };
const tool = (status: 'running' | 'completed', detail: unknown): EngineItem => ({
  type: 'tool_call',
  callId: 'call_1',
  name: 'shell',
  status,
  error: null,
  detail,
});

describe('按引擎的规则合并条目', () => {
  test('相邻的回复分段合成一条，seq 区间从第一段到最后一段', () => {
    const rows = project([row(1, assistant('Hel')), row(2, assistant('lo'))]);
    expect(rows.map((each) => [each.item, each.seqStart, each.seqEnd])).toEqual([
      [assistant('Hello'), 1, 2],
    ]);
  });

  test('插话的用户消息落在回复中间时，带同一个消息 id 的后半段接回前半段', () => {
    const rows = project([
      row(1, assistant('with the uncommit', 'msg-1')),
      row(2, { type: 'user_message', text: 'keep going' }),
      row(3, assistant('ted changes.', 'msg-1')),
    ]);
    expect(rows.map((each) => each.item)).toEqual([
      assistant('with the uncommitted changes.', 'msg-1'),
      { type: 'user_message', text: 'keep going' },
    ]);
  });

  test('越过用户消息时后半段没带消息 id 就不接', () => {
    const rows = project([
      row(1, assistant('a', 'msg-1')),
      row(2, { type: 'user_message', text: 'x' }),
      row(3, assistant('b')),
    ]);
    expect(rows).toHaveLength(3);
  });

  test('工具调用后面的回复即使消息 id 相同也另起一条', () => {
    const rows = project([
      row(1, assistant('Let me check.', 'msg-1')),
      row(2, tool('completed', { type: 'unknown', input: null, output: null })),
      row(3, assistant('Found it.', 'msg-1')),
    ]);
    expect(rows.map((each) => each.item.type)).toEqual([
      'assistant_message',
      'tool_call',
      'assistant_message',
    ]);
  });

  test('消息 id 不同的相邻回复各成一条', () => {
    expect(project([row(1, assistant('a', 'm1')), row(2, assistant('b', 'm2'))])).toHaveLength(2);
  });

  test('不同回合的回复不合', () => {
    expect(project([row(1, assistant('a'), 't1'), row(2, assistant('b'), 't2')])).toHaveLength(2);
  });

  test('相邻的思考分段合成一条；中间隔了别的就不合', () => {
    const merged = project([
      row(1, { type: 'reasoning', text: 'a' }),
      row(2, { type: 'reasoning', text: 'b' }),
    ]);
    expect(merged.map((each) => each.item)).toEqual([{ type: 'reasoning', text: 'ab' }]);
    const apart = project([
      row(1, { type: 'reasoning', text: 'a' }),
      row(2, assistant('x')),
      row(3, { type: 'reasoning', text: 'b' }),
    ]);
    expect(apart).toHaveLength(3);
  });

  test('同一次工具调用的后续更新合进第一次出现的那一行，位置不变', () => {
    const rows = project([
      row(1, tool('running', { type: 'unknown', input: { cmd: 'pwd' }, output: null })),
      row(2, assistant('working')),
      row(3, tool('completed', { type: 'shell', command: 'pwd', output: '/tmp' })),
    ]);
    expect(rows.map((each) => [each.item.type, each.seqStart, each.seqEnd])).toEqual([
      ['tool_call', 1, 3],
      ['assistant_message', 2, 2],
    ]);
    expect(rows[0]?.item).toMatchObject({
      status: 'completed',
      detail: { type: 'shell', command: 'pwd' },
    });
  });

  test('后来的更新细节认不出时保留之前认出来的细节；完成时清掉错误', () => {
    const projection = new TimelineProjection();
    const failing: EngineItem = {
      type: 'tool_call',
      callId: 'call_1',
      name: 'shell',
      status: 'running',
      error: 'x',
      detail: { type: 'shell', command: 'ls' },
    };
    projection.append(row(1, failing));
    const merged = projection.append(
      row(2, tool('completed', { type: 'unknown', input: null, output: null })),
    );
    expect(merged.item).toMatchObject({ detail: { type: 'shell', command: 'ls' }, error: null });
  });

  test('同一个 callId 在另一个回合里另成一行', () => {
    const rows = project([row(1, tool('completed', {}), 't1'), row(2, tool('running', {}), 't2')]);
    expect(rows.map((each) => each.seqStart)).toEqual([1, 2]);
  });

  test('按游标取之后变过的行：合进旧行的更新也算', () => {
    const projection = new TimelineProjection();
    for (const each of [
      row(1, tool('running', {})),
      row(2, assistant('x')),
      row(3, tool('completed', {})),
    ]) {
      projection.append(each);
    }
    expect(projection.rowsAfter(2).map((each) => each.seqStart)).toEqual([1]);
    projection.clear();
    expect(projection.list()).toEqual([]);
  });
});
