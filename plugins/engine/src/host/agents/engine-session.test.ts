import {
  agentsContract,
  clientIdSchema,
  RemoteError,
  workspacesContract,
  type ChatItem,
  type Cursor,
} from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { fakeAgent, FakeEnginePort } from '../testing/fake-engine-port.ts';
import { EngineSession } from './engine-session.ts';
import { agentsImplementation, workspacesImplementation } from './services.ts';
import type { TimelineFeedSubscriber } from './timeline-feed.ts';

const AGENT = '0b9f3a52-6c1e-4f43-9d0a-3f6c2a1b7e90';
const OTHER = '5d2c8e11-0a47-4b6e-8f3d-9c1b2a3e4f50';
const message = { messageId: 'm-1', text: '你好' };
const logs: string[] = [];
const options = {
  log: (text: string) => logs.push(text),
  receiptTiming: { pollMs: 1, timeoutMs: 30 },
};

async function setUp() {
  const port = new FakeEnginePort();
  port.addWorkspace('wks_1', '/tmp/project');
  port.putAgent(fakeAgent({ id: AGENT, workspaceId: 'wks_1' }));
  const session = await EngineSession.start(port, options);
  return { port, session };
}

async function expectCode(promise: Promise<unknown>, code: string) {
  await expect(promise).rejects.toBeInstanceOf(RemoteError);
  await expect(promise).rejects.toMatchObject({ code });
}

function collector() {
  const pushed: { item: ChatItem; position: Cursor }[] = [];
  let resets = 0;
  const subscriber: TimelineFeedSubscriber = {
    push: (item, position) => pushed.push({ item, position }),
    reset: () => {
      resets += 1;
    },
  };
  return { pushed, subscriber, resets: () => resets };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('对话的方法', () => {
  test('取对话：我们建的照翻；不是我们建的、没有的都是 NOT_FOUND', async () => {
    const { port, session } = await setUp();
    port.putAgent({ ...fakeAgent({ id: OTHER, workspaceId: 'wks_1' }), labels: {} });
    await expect(session.getAgent(AGENT)).resolves.toMatchObject({
      id: AGENT,
      workspaceId: 'wks_1',
    });
    await expectCode(session.getAgent(OTHER), 'NOT_FOUND');
    await expectCode(session.getAgent('9e8d7c6b-5a49-4382-a1b0-c9d8e7f6a5b4'), 'NOT_FOUND');
  });

  test('新建对话用目录的路径当工作目录；目录不存在回 NOT_FOUND；重放同一个 id 得到同一个', async () => {
    const { port, session } = await setUp();
    const input = { agentId: OTHER, workspaceId: 'wks_1', provider: 'codex', message };
    await expect(session.createAgent(input)).resolves.toMatchObject({
      id: OTHER,
      provider: 'codex',
    });
    await session.createAgent(input);
    expect(port.calls.filter((call) => call.startsWith('createAgent'))).toEqual([
      `createAgent ${OTHER} /tmp/project`,
      `createAgent ${OTHER} /tmp/project`,
    ]);
    await expectCode(session.createAgent({ ...input, workspaceId: 'wks_9' }), 'NOT_FOUND');
  });

  test('发消息：运行中排队回 queued 和排队项的 id，其余回 sent；运行中怎么办原样交给引擎', async () => {
    const { port, session } = await setUp();
    await expect(session.send(AGENT, message, 'steer')).resolves.toEqual({
      deliveryStatus: 'sent',
    });
    port.updateAgent(AGENT, { status: 'running' });
    await expect(session.send(AGENT, message, 'queue')).resolves.toEqual({
      deliveryStatus: 'queued',
      queuedMessageId: 'm-1',
    });
    expect(port.calls).toContain(`sendMessage ${AGENT} steer 你好`);
  });

  test('换提供方：空闲时换好带回新的对话；运行中不排队回 CONFLICT，排队回 queued', async () => {
    const { port, session } = await setUp();
    await expect(
      session.switchProvider(AGENT, { provider: 'codex', message, shouldQueue: false }),
    ).resolves.toMatchObject({ deliveryStatus: 'switched', agent: { provider: 'codex' } });
    port.updateAgent(AGENT, { status: 'running' });
    await expectCode(
      session.switchProvider(AGENT, { provider: 'claude', message, shouldQueue: false }),
      'CONFLICT',
    );
    await expect(
      session.switchProvider(AGENT, { provider: 'claude', message, shouldQueue: true }),
    ).resolves.toEqual({ deliveryStatus: 'queued', queuedMessageId: 'm-1' });
  });

  test('停止、归档交给引擎', async () => {
    const { port, session } = await setUp();
    await session.cancel(AGENT);
    await expect(session.archive(AGENT)).resolves.toBe('2026-12-04T00:00:00.000Z');
    expect(port.calls).toEqual(expect.arrayContaining([`cancel ${AGENT}`, `archive ${AGENT}`]));
  });

  test('列提供方：引擎配置里关掉的不列', async () => {
    const { port, session } = await setUp();
    port.providers = [
      { provider: 'claude', status: 'ready', label: 'Claude', models: [{ id: 's', label: 'S' }] },
      { provider: 'pi', status: 'ready', enabled: false },
    ];
    await expect(session.listProviders()).resolves.toEqual([
      expect.objectContaining({
        id: 'claude',
        models: [expect.objectContaining({ id: 's', isDefault: false })],
      }),
    ]);
  });
});

describe('回答待处理请求只处理一次', () => {
  const permission = { id: 'perm-1', provider: 'claude', name: 'Bash', kind: 'tool' as const };

  test('请求还在：转发，等它从待处理里消失才返回', async () => {
    const { port, session } = await setUp();
    port.updateAgent(AGENT, { pendingPermissions: [permission] });
    await session.respond(AGENT, 'perm-1', { behavior: 'allow' });
    expect(port.responses).toEqual([{ behavior: 'allow' }]);
  });

  test('同时回答两次：先到的成功，后到的回 CONFLICT，引擎只收到一次', async () => {
    const { port, session } = await setUp();
    port.updateAgent(AGENT, { pendingPermissions: [permission] });
    const results = await Promise.allSettled([
      session.respond(AGENT, 'perm-1', { behavior: 'allow' }),
      session.respond(AGENT, 'perm-1', { behavior: 'deny', message: '不行' }),
    ]);
    expect(results[0]?.status).toBe('fulfilled');
    expect(results[1]).toMatchObject({ status: 'rejected', reason: { code: 'CONFLICT' } });
    expect(port.responses).toHaveLength(1);
  });

  test('转发了但请求一直没消失：回 UNKNOWN_OUTCOME，之后的回答照常排队处理', async () => {
    const { port, session } = await setUp();
    port.updateAgent(AGENT, { pendingPermissions: [permission] });
    port.shouldResolvePermissions = false;
    await expectCode(session.respond(AGENT, 'perm-1', { behavior: 'allow' }), 'UNKNOWN_OUTCOME');
    port.shouldResolvePermissions = true;
    await session.respond(AGENT, 'perm-1', { behavior: 'allow' });
    expect(port.responses).toHaveLength(2);
  });
});

describe('条目流', () => {
  test('开场是最后一页，之后的流式分段原地更新同一条', async () => {
    const { port, session } = await setUp();
    port.appendRow(AGENT, { type: 'user_message', text: 'hi', clientMessageId: 'm-1' });
    const feed = await session.timelines.acquire(AGENT);
    const { pushed, subscriber } = collector();
    const opening = await feed.subscribe(undefined, subscriber);
    expect(opening.mode).toBe('snapshot');
    expect(opening.page.items.map((item) => [item.kind, item.data])).toEqual([
      ['message.user', { text: 'hi', messageId: 'm-1' }],
    ]);
    port.appendRow(AGENT, { type: 'assistant_message', text: 'He' });
    port.appendRow(AGENT, { type: 'assistant_message', text: 'llo' });
    await flush();
    expect(pushed.map(({ item, position }) => [item.id, item.data, position.seq])).toEqual([
      ['seq:2', { text: 'He' }, 2],
      ['seq:2', { text: 'Hello' }, 3],
    ]);
  });

  test('开场之前来的推送不丢也不重复', async () => {
    const { port, session } = await setUp();
    port.appendRow(AGENT, { type: 'user_message', text: 'hi' });
    const opening = session.timelines.acquire(AGENT);
    port.appendRow(AGENT, { type: 'assistant_message', text: 'x' }, { shouldDeliver: true });
    const feed = await opening;
    const { pushed, subscriber } = collector();
    const result = await feed.subscribe(undefined, subscriber);
    expect(result.page.items.map((item) => item.id)).toEqual(['seq:1', 'seq:2']);
    expect(result.position.seq).toBe(2);
    expect(pushed).toEqual([]);
  });

  test('带游标续订：接得上只给游标之后变过的；epoch 不对、太旧都回整份并写明原因', async () => {
    const { port, session } = await setUp();
    port.appendRow(AGENT, { type: 'user_message', text: 'a' });
    port.appendRow(AGENT, { type: 'assistant_message', text: 'b' });
    const feed = await session.timelines.acquire(AGENT);
    const changes = await feed.subscribe({ epoch: 'epoch-1', seq: 1 }, collector().subscriber);
    expect([changes.mode, changes.page.items.map((item) => item.id)]).toEqual([
      'changes',
      ['seq:2'],
    ]);
    const wrongEpoch = await feed.subscribe({ epoch: 'other', seq: 1 }, collector().subscriber);
    expect([wrongEpoch.mode, wrongEpoch.reason, wrongEpoch.page.reset]).toEqual([
      'snapshot',
      'epoch-changed',
      true,
    ]);
    const ahead = await feed.subscribe({ epoch: 'epoch-1', seq: 9 }, collector().subscriber);
    expect([ahead.mode, ahead.reason]).toEqual(['snapshot', 'cursor-expired']);
  });

  test('seq 跳号或者断线恢复：按游标补上漏掉的行', async () => {
    const { port, session } = await setUp();
    const feed = await session.timelines.acquire(AGENT);
    const { pushed, subscriber } = collector();
    await feed.subscribe(undefined, subscriber);
    port.appendRow(AGENT, { type: 'user_message', text: 'a' }, { shouldDeliver: false });
    port.appendRow(AGENT, { type: 'assistant_message', text: 'b' });
    await flush();
    expect(pushed.map(({ item }) => item.id)).toEqual(['seq:1', 'seq:2']);
    port.appendRow(AGENT, { type: 'error', message: 'x' }, { shouldDeliver: false });
    port.restoreTimeline(AGENT);
    await flush();
    expect(pushed.map(({ item }) => item.id)).toEqual(['seq:1', 'seq:2', 'seq:3']);
  });

  test('引擎换了这条历史：所有订阅方收到 reset，重订时拿到新的整份', async () => {
    const { port, session } = await setUp();
    port.appendRow(AGENT, { type: 'user_message', text: 'a' });
    const feed = await session.timelines.acquire(AGENT);
    const first = collector();
    await feed.subscribe(undefined, first.subscriber);
    port.epoch = 'epoch-2';
    port.replaceTimeline(AGENT);
    await flush();
    expect(first.resets()).toBe(1);
    const again = await feed.subscribe({ epoch: 'epoch-1', seq: 1 }, collector().subscriber);
    expect([again.mode, again.reason, again.page.epoch]).toEqual([
      'snapshot',
      'epoch-changed',
      'epoch-2',
    ]);
  });

  test('引擎插件贡献的条目不往外送，认不出的条目跳过并记日志，seq 照样往前走', async () => {
    const { port, session } = await setUp();
    const feed = await session.timelines.acquire(AGENT);
    const { pushed, subscriber } = collector();
    await feed.subscribe(undefined, subscriber);
    port.appendRow(AGENT, { type: 'plugin', id: 'p', pluginId: 'x' });
    port.appendRow(AGENT, { type: 'teleport' });
    port.appendRow(AGENT, { type: 'reasoning', text: 'r' });
    await flush();
    expect(pushed.map(({ item, position }) => [item.id, position.seq])).toEqual([['seq:3', 3]]);
    expect(logs.some((line) => line.includes('认不出'))).toBe(true);
  });

  test('最后一个订阅方走了就不再向引擎订', async () => {
    const { port, session } = await setUp();
    const feed = await session.timelines.acquire(AGENT);
    const { subscriber } = collector();
    await feed.subscribe(undefined, subscriber);
    feed.unsubscribe(subscriber);
    await session.timelines.releaseIfIdle(AGENT);
    expect(port.calls).toContain(`releaseTimeline ${AGENT}`);
  });

  test('拉历史按引擎合好的页翻成条目', async () => {
    const { port, session } = await setUp();
    port.appendRow(AGENT, { type: 'assistant_message', text: 'a' });
    port.appendRow(AGENT, { type: 'assistant_message', text: 'b' });
    const page = await session.fetchTimeline(AGENT, { direction: 'tail' });
    expect(page.items.map((item) => [item.id, item.data, item.position.seqEnd])).toEqual([
      ['seq:1', { text: 'ab' }, 2],
    ]);
  });
});

function sinkRecorder() {
  const events: unknown[] = [];
  return {
    events,
    sink: { push: (event: unknown) => events.push(event), reset: () => undefined },
  };
}

const call = { clientId: clientIdSchema.parse('test-client') };

describe('服务的实现', () => {
  test('引擎没连着时方法回 UNAVAILABLE', async () => {
    const agents = agentsImplementation({ current: () => undefined });
    const input = agentsContract.methods.get.input.parse({ agentId: AGENT });
    await expect(agents.methods.get(input, call)).rejects.toMatchObject({ code: 'UNAVAILABLE' });
  });

  test('对话列表按目录、归档过滤，变化按过滤条件推 upsert 或 remove', async () => {
    const { port, session } = await setUp();
    const agents = agentsImplementation({ current: () => session });
    const args = agentsContract.topics.list.args.parse({ filter: { workspaceIds: ['wks_1'] } });
    const { events, sink } = sinkRecorder();
    const subscription = await agents.topics.list(args, { cursor: undefined }, sink);
    expect(subscription.opening.data.items.map((agent) => agent.id)).toEqual([AGENT]);
    port.updateAgent(AGENT, { title: '新标题' });
    port.updateAgent(AGENT, { archivedAt: '2026-12-04T00:00:01.000Z' });
    expect(events).toEqual([
      { kind: 'upsert', agent: expect.objectContaining({ title: '新标题' }) },
      { kind: 'remove', agentId: AGENT },
    ]);
    subscription.dispose();
  });

  test('条目流和排队的话题经共用的那一份推送', async () => {
    const { port, session } = await setUp();
    const agents = agentsImplementation({ current: () => session });
    const args = agentsContract.topics.timeline.args.parse({ agentId: AGENT });
    const timeline = sinkRecorder();
    const opened = await agents.topics.timeline(args, { cursor: undefined }, timeline.sink);
    port.appendRow(AGENT, { type: 'error', message: 'x' });
    await flush();
    expect(timeline.events).toEqual([
      { kind: 'item', item: expect.objectContaining({ kind: 'error' }) },
    ]);
    expect(opened.opening.position).toEqual({ epoch: 'epoch-1', seq: 0 });
    opened.dispose();
    const queue = sinkRecorder();
    const queued = await agents.topics.queue(args, { cursor: undefined }, queue.sink);
    expect(queued.opening.data).toEqual({ held: false, items: [] });
    port.pushQueue(AGENT, true, [
      {
        id: 'q',
        enqueuedAt: 'now',
        text: 't',
        held: true,
        state: 'queued',
        sender: { kind: 'user' },
      },
    ]);
    expect(queue.events).toEqual([
      {
        held: true,
        items: [{ id: 'q', enqueuedAt: 'now', text: 't', held: true, state: 'queued' }],
      },
    ]);
    queued.dispose();
  });

  test('目录：按路径打开；列表按 id 过滤', async () => {
    const { session } = await setUp();
    const workspaces = workspacesImplementation({ current: () => session });
    const opened = await workspaces.methods.open({ path: '/tmp/other' }, call);
    const args = workspacesContract.topics.list.args.parse({ ids: [opened.id] });
    const subscription = await workspaces.topics.list(
      args,
      { cursor: { epoch: 'e', seq: 1 } },
      sinkRecorder().sink,
    );
    expect(subscription.opening).toMatchObject({
      reason: 'cursor-expired',
      data: { items: [{ path: '/tmp/other' }] },
    });
  });
});
