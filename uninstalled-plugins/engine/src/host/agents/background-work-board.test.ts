import { RemoteError, type BackgroundWorkState } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { FakeEnginePort } from '../testing/fake-engine-port.ts';
import { BackgroundWorkBoard } from './background-work-board.ts';

const AGENT = 'agent-a';
const OTHER = 'agent-b';
const STARTED_AT = '2026-12-06T00:00:00.000Z';
const server = {
  id: 'bg-1',
  kind: 'shell',
  description: 'dev server',
  command: 'pnpm dev',
  startedAt: STARTED_AT,
  canStop: true,
  stopToken: 'token-1',
};
const watcher = { id: 'bg-2', kind: 'monitor', description: null, startedAt: STARTED_AT };
const serverOut = {
  id: 'bg-1',
  kind: 'shell',
  description: 'dev server',
  command: 'pnpm dev',
  startedAt: STARTED_AT,
  canStop: true,
};
const watcherOut = {
  id: 'bg-2',
  kind: 'monitor',
  description: null,
  command: null,
  startedAt: STARTED_AT,
  canStop: false,
};

// 引擎手里有清单的对话，照引擎：对话快照上带着后台任务的个数
function setUp() {
  const port = new FakeEnginePort();
  const logs: Record<string, unknown>[] = [];
  const withInventory = new Set<string>();
  const board = new BackgroundWorkBoard(port, {
    log: (_message, details) => logs.push(details),
    hasInventory: (agentId) => withInventory.has(agentId),
  });
  board.watch();
  const place = (agentId: string, items: Parameters<FakeEnginePort['setBackgroundWork']>[1]) => {
    withInventory.add(agentId);
    port.setBackgroundWork(agentId, items, { shouldDeliver: false });
  };
  return { port, board, logs, place };
}

function recorder() {
  const states: BackgroundWorkState[] = [];
  return { states, subscriber: (state: BackgroundWorkState) => states.push(state) };
}

async function expectCode(promise: Promise<unknown>, code: string) {
  await expect(promise).rejects.toBeInstanceOf(RemoteError);
  await expect(promise).rejects.toMatchObject({ code });
}

describe('后台任务的订阅', () => {
  test('开场是这个对话现在的整份：引擎还没推过就问它一次；停用的凭据不往外送', async () => {
    const { port, board, place } = setUp();
    place(AGENT, [server, watcher]);
    const state = await board.subscribe(AGENT, recorder().subscriber);
    expect(state).toEqual({ items: [serverOut, watcherOut] });
    expect(JSON.stringify(state)).not.toContain('token-1');
    await board.subscribe(AGENT, recorder().subscriber);
    expect(port.calls.filter((call) => call.startsWith('listBackgroundWork'))).toEqual([
      `listBackgroundWork ${AGENT}`,
    ]);
  });

  test('引擎推过的以推送为准，不再问', async () => {
    const { port, board } = setUp();
    port.setBackgroundWork(AGENT, [watcher]);
    await expect(board.subscribe(AGENT, recorder().subscriber)).resolves.toEqual({
      items: [watcherOut],
    });
    expect(port.calls).toEqual([]);
  });

  test('引擎手里还没有这个对话的清单：不去要（要了会报错），当成空的；之后有了照样拿得到、推得到', async () => {
    const { port, board, place } = setUp();
    const { states, subscriber } = recorder();
    await expect(board.subscribe(AGENT, subscriber)).resolves.toEqual({ items: [] });
    expect(port.calls).toEqual([]);
    await expectCode(board.stop(AGENT, 'bg-1'), 'NOT_FOUND');
    place(AGENT, [watcher]);
    await expect(board.subscribe(AGENT, recorder().subscriber)).resolves.toEqual({
      items: [watcherOut],
    });
    port.setBackgroundWork(AGENT, [server]);
    expect(states).toEqual([{ items: [serverOut] }]);
  });

  test('每次变化推一份新的整份，只推给订了这个对话的；退订以后不再推', async () => {
    const { port, board } = setUp();
    const mine = recorder();
    const others = recorder();
    await board.subscribe(AGENT, mine.subscriber);
    await board.subscribe(OTHER, others.subscriber);
    port.setBackgroundWork(AGENT, [server]);
    port.setBackgroundWork(AGENT, []);
    expect(mine.states).toEqual([{ items: [serverOut] }, { items: [] }]);
    expect(others.states).toEqual([]);
    board.unsubscribe(AGENT, mine.subscriber);
    port.setBackgroundWork(AGENT, [server]);
    expect(mine.states).toHaveLength(2);
  });

  test('问引擎的这段时间里推送到了，以推送的为准', async () => {
    const { port, board, place } = setUp();
    place(AGENT, [watcher]);
    const opening = board.subscribe(AGENT, recorder().subscriber);
    port.setBackgroundWork(AGENT, [server]);
    await expect(opening).resolves.toEqual({ items: [serverOut] });
  });
});

describe('停一件后台任务', () => {
  test('带着这一项的凭据交给引擎；停了以后订阅方收到少了它的整份', async () => {
    const { port, board, place } = setUp();
    place(AGENT, [server, watcher]);
    const { states, subscriber } = recorder();
    await board.subscribe(AGENT, subscriber);
    await board.stop(AGENT, 'bg-1');
    expect(port.calls).toContain(`stopBackgroundWork ${AGENT} bg-1 token-1`);
    expect(states).toEqual([{ items: [watcherOut] }]);
  });

  test('没人订过也能停：先向引擎要一次整份', async () => {
    const { port, board, place } = setUp();
    place(AGENT, [server]);
    await board.stop(AGENT, 'bg-1');
    expect(port.calls).toEqual([
      `listBackgroundWork ${AGENT}`,
      `stopBackgroundWork ${AGENT} bg-1 token-1`,
    ]);
  });

  test('没有这一项回 NOT_FOUND；不能停、没给凭据回 CONFLICT，都不交给引擎', async () => {
    const { port, board } = setUp();
    const withoutToken = { ...server, id: 'bg-3', stopToken: undefined };
    port.setBackgroundWork(AGENT, [watcher, withoutToken]);
    await expectCode(board.stop(AGENT, 'bg-9'), 'NOT_FOUND');
    await expectCode(board.stop(AGENT, 'bg-2'), 'CONFLICT');
    await expectCode(board.stop(AGENT, 'bg-3'), 'CONFLICT');
    expect(port.calls).toEqual([]);
  });

  test('引擎没停成回 CONFLICT；引擎的错误文字只进日志', async () => {
    const { port, board, logs } = setUp();
    port.setBackgroundWork(AGENT, [server]);
    port.stopFailure = 'engine says no';
    const stopping = board.stop(AGENT, 'bg-1');
    await expectCode(stopping, 'CONFLICT');
    await expect(stopping).rejects.not.toMatchObject({
      message: expect.stringContaining('engine says no'),
    });
    expect(logs).toEqual([{ agentId: AGENT, itemId: 'bg-1', error: 'Error: engine says no' }]);
  });
});
