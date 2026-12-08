import { describe, expect, test } from 'vitest';
import { toChatItem } from './chat-item.ts';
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

// 用例对照内部引擎 0.19.1 的 TimelineProjection.stampTurnMetrics：统计挂在界面放回合尾巴的那一行上
const METRICS = [{ label: 'Elapsed', value: '1.2s' }];
const user = (text: string): EngineItem => ({ type: 'user_message', text });
const runningToolFields = {
  type: 'tool_call' as const,
  callId: 'call_1',
  name: 'shell',
  status: 'running' as const,
  error: null,
  detail: { type: 'unknown', input: null, output: null },
};
const runningTool: EngineItem = runningToolFields;

// 从 CLI 的记录重放出来的行：没有回合 id
function replayed(seq: number, item: EngineItem): EngineRow {
  return { ...row(seq, item), turnId: undefined };
}

function stampAfter(rows: readonly EngineRow[], turnId: string | undefined) {
  const projection = new TimelineProjection();
  for (const each of rows) {
    projection.append(each);
  }
  const footer = projection.stampTurnMetrics(METRICS, { turnId, atSeq: rows.length });
  return { projection, footer };
}

describe('回合统计挂在哪一行', () => {
  test('这一轮最后一条回复；它后面还有工具调用也是它', () => {
    const rows = [row(1, user('q')), row(2, assistant('a', 'm1')), row(3, runningTool)];
    expect(stampAfter(rows, 't1').footer).toMatchObject({ seqStart: 2, turnMetrics: METRICS });
    const withLaterReply = [...rows, row(4, assistant('b', 'm2'))];
    expect(stampAfter(withLaterReply, 't1').footer?.seqStart).toBe(4);
  });

  test('没有回复时是最后一条工具调用；最后一行不是工具调用就不挂', () => {
    expect(stampAfter([row(1, user('q')), row(2, runningTool)], 't1').footer?.seqStart).toBe(2);
    const endsWithReasoning = [row(1, runningTool), row(2, { type: 'reasoning', text: 'r' })];
    expect(stampAfter(endsWithReasoning, 't1').footer).toBeUndefined();
  });

  test('只在这一轮里找：上一轮的回复不算，这一轮没写过行就不挂', () => {
    const rows = [
      row(1, assistant('old'), 't1'),
      row(2, user('q'), 't2'),
      row(3, runningTool, 't2'),
    ];
    expect(stampAfter(rows, 't2').footer?.seqStart).toBe(3);
    expect(stampAfter([row(1, assistant('old'), 't1')], 't2').footer).toBeUndefined();
    expect(stampAfter([], 't1').footer).toBeUndefined();
  });

  test('重放出来的行没有回合 id：算末尾那一轮，用户消息、替 agent 送进来的提示各开新的一轮', () => {
    const afterUser = [
      replayed(1, assistant('old')),
      replayed(2, user('q')),
      replayed(3, runningTool),
    ];
    expect(stampAfter(afterUser, 't9').footer?.seqStart).toBe(3);
    expect(stampAfter(afterUser, undefined).footer?.seqStart).toBe(3);
    const heartbeat: EngineItem = {
      type: 'tool_call',
      callId: 'call_2',
      name: 'heartbeat',
      status: 'completed',
      error: null,
      detail: { type: 'unknown', input: null, output: null },
    };
    const afterPrompt = [replayed(1, assistant('old')), replayed(2, heartbeat)];
    expect(stampAfter(afterPrompt, undefined).footer?.seqStart).toBe(2);
    const sameTurn = [
      replayed(1, user('q')),
      replayed(2, assistant('a')),
      replayed(3, runningTool),
    ];
    expect(stampAfter(sameTurn, undefined).footer?.seqStart).toBe(2);
  });

  test('挂上的统计留在那一行上：列表里看得到，后来合进同一行的更新不冲掉它', () => {
    const { projection } = stampAfter([row(1, user('q')), row(2, runningTool)], 't1');
    expect(projection.list().map((each) => each.turnMetrics)).toEqual([undefined, METRICS]);
    const updated = projection.append(row(3, tool('completed', { type: 'shell', command: 'ls' })));
    expect(updated).toMatchObject({ seqStart: 2, seqEnd: 3, turnMetrics: METRICS });
  });

  test('历史里带着统计的行照样带着；带统计的后续更新合进来时以它为准', () => {
    const projection = new TimelineProjection();
    projection.append({ ...row(1, runningTool), turnMetrics: METRICS });
    const later = [{ label: 'Elapsed', value: '2.0s' }];
    const merged = projection.append({ ...row(2, runningTool), turnMetrics: later });
    expect(merged.turnMetrics).toEqual(later);
  });

  test('按游标取之后变过的行：条目流走到游标那里或更后面才挂上统计的行也算', () => {
    const { projection } = stampAfter([row(1, user('q')), row(2, assistant('a'))], 't1');
    expect(projection.rowsAfter(2).map((each) => each.seqStart)).toEqual([2]);
    expect(projection.rowsAfter(3)).toEqual([]);
    projection.append(row(3, user('next'), 't2'));
    expect(projection.rowsAfter(1).map((each) => each.seqStart)).toEqual([2, 3]);
    expect(projection.rowsAfter(3)).toEqual([]);
  });
});

// 对照内部引擎 0.19.1 的「退役」：位置落在 [retireFromSeq, seq) 的活动行离开对话
describe('撤回', () => {
  test('从 fromSeq 起的行离开对话，前面的留着；按行开始的位置算，后来才合完的那一行留着', () => {
    const projection = new TimelineProjection();
    for (const each of [
      row(1, user('一')),
      row(2, runningTool),
      row(3, user('二'), 't2'),
      row(4, assistant('答二'), 't2'),
      row(5, tool('completed', { type: 'shell', command: 'ls' })),
    ]) {
      projection.append(each);
    }
    projection.retire(3);
    expect(projection.list().map((each) => [each.seqStart, each.seqEnd])).toEqual([
      [1, 1],
      [2, 5],
    ]);
  });

  test('被撤掉的工具调用不再认：之后同一个 callId 再来，另起一行；留下的工具调用照常合', () => {
    const projection = new TimelineProjection();
    const other: EngineItem = { ...runningToolFields, callId: 'call_2' };
    projection.append(row(1, runningTool));
    projection.append(row(2, user('二'), 't2'));
    projection.append(row(3, other, 't2'));
    projection.retire(2);
    projection.append(row(5, other, 't2'));
    projection.append(row(6, tool('completed', { type: 'shell', command: 'ls' })));
    expect(projection.list().map((each) => [each.seqStart, each.seqEnd])).toEqual([
      [1, 6],
      [5, 5],
    ]);
  });
});

const failure = (text: string): EngineItem => assistant(`[System Error] ${text}`);
const ignoreLog = () => undefined;
const translated = (rows: readonly EngineRow[]) =>
  rows.map((each) => toChatItem(each, 'ep', ignoreLog));

/** 不带回合号的一行（引擎记系统报错就是这样）。 */
function rowWithoutTurn(seq: number, item: EngineItem): EngineRow {
  return { ...row(seq, item), turnId: undefined };
}

describe('引擎记的系统报错（不带回合号、以前缀开头的回复）', () => {
  // 引擎自己的规则里两边都没有回合号也算同一回合，会拼成「前一段回复[System Error] …」
  test('前一条回复也没有回合号：报错不接上去，翻出来一条回复、一张出错卡', () => {
    const rows = project([
      rowWithoutTurn(1, assistant('a reply without a turn')),
      rowWithoutTurn(2, failure('Claude stopped unexpectedly')),
    ]);
    expect(rows.map((each) => each.item)).toEqual([
      assistant('a reply without a turn'),
      failure('Claude stopped unexpectedly'),
    ]);
    expect(translated(rows).map((item) => item?.kind)).toEqual(['message.assistant', 'error']);
  });

  test('连着两条不同的报错：各是一张出错卡，不拼成一张', () => {
    const rows = project([
      rowWithoutTurn(1, failure('first failure')),
      rowWithoutTurn(2, failure('second failure')),
    ]);
    expect(translated(rows).map((item) => item?.data)).toEqual([
      { message: 'first failure' },
      { message: 'second failure' },
    ]);
  });

  test('模型的回复流式来、头两块凑成了前缀：带着回合号，前后一直是同一条回复', () => {
    const projection = new TimelineProjection();
    const first = projection.append(row(1, assistant('[System')));
    const merged = projection.append(row(2, assistant(' Error] not really an error')));
    expect(toChatItem(first, 'ep', ignoreLog)).toMatchObject({
      id: 'seq:1',
      kind: 'message.assistant',
    });
    expect(toChatItem(merged, 'ep', ignoreLog)).toMatchObject({
      id: 'seq:1',
      kind: 'message.assistant',
      data: { text: '[System Error] not really an error' },
    });
  });
});
