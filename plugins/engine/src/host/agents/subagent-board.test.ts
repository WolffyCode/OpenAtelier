import type { SubagentEvent } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { FakeEnginePort, fakeSubagent } from '../testing/fake-engine-port.ts';
import { SubagentBoard } from './subagent-board.ts';

const AGENT = 'agent-a';
const OTHER = 'agent-b';

function setUp() {
  const port = new FakeEnginePort();
  const board = new SubagentBoard(port);
  board.watch();
  return { port, board };
}

function recorder() {
  const events: SubagentEvent[] = [];
  return { events, subscriber: (event: SubagentEvent) => events.push(event) };
}

describe('子 agent 的列表', () => {
  test('开场是这个对话现在的子 agent，按白名单翻：工作目录、所属对话不往外送，没给的补成 null', async () => {
    const { port, board } = setUp();
    port.putSubagent(fakeSubagent(AGENT, 'sub-1', { subtitle: undefined }));
    port.putSubagent(fakeSubagent(OTHER, 'sub-9'));
    const list = await board.subscribe(AGENT, recorder().subscriber);
    expect(list).toEqual({
      items: [
        {
          id: 'sub-1',
          parentSubagentId: null,
          provider: 'claude',
          title: 'general-purpose',
          description: '查一下',
          subtitle: null,
          status: 'running',
          createdAt: '2026-12-04T00:00:00.000Z',
          updatedAt: '2026-12-04T00:00:00.000Z',
          toolCallId: 'sub-1',
        },
      ],
    });
  });

  test('之后推新增、变化和离开的，只推给订了这个对话的；退订以后不再推', async () => {
    const { port, board } = setUp();
    const mine = recorder();
    const others = recorder();
    await board.subscribe(AGENT, mine.subscriber);
    await board.subscribe(OTHER, others.subscriber);
    port.putSubagent(fakeSubagent(AGENT, 'sub-1'));
    port.putSubagent(fakeSubagent(AGENT, 'sub-1', { status: 'completed' }));
    port.removeSubagent(AGENT, 'sub-1');
    expect(mine.events).toEqual([
      { kind: 'upsert', subagent: expect.objectContaining({ id: 'sub-1', status: 'running' }) },
      { kind: 'upsert', subagent: expect.objectContaining({ id: 'sub-1', status: 'completed' }) },
      { kind: 'remove', subagentId: 'sub-1' },
    ]);
    expect(others.events).toEqual([]);
    board.unsubscribe(AGENT, mine.subscriber);
    port.putSubagent(fakeSubagent(AGENT, 'sub-2'));
    expect(mine.events).toHaveLength(3);
  });

  test('向引擎要列表的这段时间里来的变化不丢：开场里已经是变化之后的', async () => {
    const { port, board } = setUp();
    port.putSubagent(fakeSubagent(AGENT, 'sub-1'));
    const opening = board.subscribe(AGENT, recorder().subscriber);
    port.putSubagent(fakeSubagent(AGENT, 'sub-1', { status: 'completed' }));
    port.putSubagent(fakeSubagent(AGENT, 'sub-2'));
    const list = await opening;
    expect(list.items.map((each) => [each.id, each.status])).toEqual([
      ['sub-1', 'completed'],
      ['sub-2', 'running'],
    ]);
  });

  test('几个人订同一个对话只向引擎要一次；都走了再来订会重新要', async () => {
    const { port, board } = setUp();
    const first = recorder();
    const second = recorder();
    await Promise.all([
      board.subscribe(AGENT, first.subscriber),
      board.subscribe(AGENT, second.subscriber),
    ]);
    board.unsubscribe(AGENT, first.subscriber);
    board.unsubscribe(AGENT, second.subscriber);
    await board.subscribe(AGENT, first.subscriber);
    expect(port.calls.filter((call) => call.startsWith('listSubagents'))).toEqual([
      `listSubagents ${AGENT}`,
      `listSubagents ${AGENT}`,
    ]);
  });

  test('有没有这个子 agent：问引擎现在的列表', async () => {
    const { port, board } = setUp();
    port.putSubagent(fakeSubagent(AGENT, 'sub-1'));
    await expect(board.has(AGENT, 'sub-1')).resolves.toBe(true);
    await expect(board.has(AGENT, 'sub-2')).resolves.toBe(false);
    await expect(board.has(OTHER, 'sub-1')).resolves.toBe(false);
  });
});
