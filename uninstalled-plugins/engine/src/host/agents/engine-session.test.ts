import {
  agentIdSchema,
  agentsContract,
  clientIdSchema,
  createCancellation,
  RemoteError,
  workspacesContract,
  z,
  type ChatItem,
  type Cursor,
} from '@openatelier/sdk';
import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { fakeAgent, FakeEnginePort, fakeSubagent } from '../testing/fake-engine-port.ts';
import { DRAFT_COMMANDS_FRESH_MS } from './draft-commands.ts';
import { EngineSession } from './engine-session.ts';
import { agentsImplementation, workspacesImplementation, type SessionSource } from './services.ts';
import type { TimelineFeedSubscriber } from './timeline-feed.ts';
import { UNREAD_MARKS_FILE, UnreadMarks } from './unread-marks.ts';

const AGENT = '0b9f3a52-6c1e-4f43-9d0a-3f6c2a1b7e90';
const OTHER = '5d2c8e11-0a47-4b6e-8f3d-9c1b2a3e4f50';
const message = { messageId: 'm-1', text: '你好' };
const logs: string[] = [];
const PRIVATE_DIRECTORY_MODE = 0o700;
const FILE_MODE_BITS = 0o777;
let temporaryRoot = '';

beforeAll(async () => {
  temporaryRoot = await mkdtemp(join(tmpdir(), 'oa-engine-session-'));
});

afterAll(async () => {
  await rm(temporaryRoot, { recursive: true, force: true });
});

async function setUp() {
  const port = new FakeEnginePort();
  port.addWorkspace('wks_1', '/tmp/project');
  port.putAgent(fakeAgent({ id: AGENT, workspaceId: 'wks_1' }));
  const home = await mkdtemp(join(temporaryRoot, 'home-'));
  const privateRoot = join(home, 'private');
  const uploadsRoot = join(home, 'uploads');
  const marksFile = join(home, UNREAD_MARKS_FILE);
  const unreadMarks = await UnreadMarks.load(marksFile, (text) => logs.push(text));
  const session = await EngineSession.start(port, {
    log: (text: string) => logs.push(text),
    privateRoot,
    uploadsRoot,
    unreadMarks,
  });
  return { port, session, privateRoot, uploadsRoot, marksFile, unreadMarks };
}

async function expectCode(promise: Promise<unknown>, code: string) {
  await expect(promise).rejects.toBeInstanceOf(RemoteError);
  await expect(promise).rejects.toMatchObject({ code });
}

function collector() {
  const pushed: { item: ChatItem; position: Cursor }[] = [];
  const refreshed: ChatItem[] = [];
  const retired: { fromSeq: number; seq: number }[] = [];
  let resets = 0;
  const subscriber: TimelineFeedSubscriber = {
    push: (item, position) => pushed.push({ item, position }),
    refresh: (item) => refreshed.push(item),
    retire: (fromSeq, position) => retired.push({ fromSeq, seq: position.seq }),
    reset: () => {
      resets += 1;
    },
  };
  return { pushed, refreshed, retired, subscriber, resets: () => resets };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('对话的方法', () => {
  test('取对话：照翻；引擎里没有的回 NOT_FOUND', async () => {
    const { session } = await setUp();
    await expect(session.getAgent(AGENT)).resolves.toMatchObject({
      id: AGENT,
      workspaceId: 'wks_1',
    });
    await expectCode(session.getAgent(OTHER), 'NOT_FOUND');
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

  test('换提供方：换好带回新的对话，排到这一轮之后回 queued；运行中能不能换由引擎判断', async () => {
    const { port, session } = await setUp();
    await expect(
      session.switchProvider(AGENT, { provider: 'codex', message, shouldQueue: false }),
    ).resolves.toMatchObject({ deliveryStatus: 'switched', agent: { provider: 'codex' } });
    port.updateAgent(AGENT, { status: 'running' });
    await session.switchProvider(AGENT, { provider: 'claude', message, shouldQueue: false });
    expect(port.calls).toContain(`switchProvider ${AGENT} claude queue=false`);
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

describe('回答待处理请求', () => {
  test('照引擎直接转发；同一个请求回答两次，两次都原样交给引擎（后到的由引擎忽略）', async () => {
    const { port, session } = await setUp();
    port.updateAgent(AGENT, {
      pendingPermissions: [{ id: 'perm-1', provider: 'claude', name: 'Bash', kind: 'tool' }],
    });
    await session.respond(AGENT, 'perm-1', { behavior: 'allow' });
    await session.respond(AGENT, 'perm-1', { behavior: 'deny', message: '不行' });
    expect(port.responses).toEqual([{ behavior: 'allow' }, { behavior: 'deny', message: '不行' }]);
    expect(port.agents.get(AGENT)?.pendingPermissions).toEqual([]);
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

const TURN_METRICS = [
  { label: 'Elapsed', value: '1.2s' },
  { label: 'Cost', value: '$0.01', tone: 'warning' as const },
];

// 只有回复和工具调用这两类条目能带回合统计
function metricsOf(item: ChatItem) {
  return 'turnMetrics' in item ? item.turnMetrics : undefined;
}

describe('回合统计', () => {
  test('一轮跑完：尾巴那一条带着统计原地刷新一次，不占 seq（不当成新增的推）', async () => {
    const { port, session } = await setUp();
    port.appendRow(AGENT, { type: 'user_message', text: 'hi' });
    const feed = await session.timelines.acquire(AGENT);
    const { pushed, refreshed, subscriber } = collector();
    await feed.subscribe(undefined, subscriber);
    port.appendRow(AGENT, { type: 'assistant_message', text: 'done' });
    port.completeTurn(AGENT, TURN_METRICS);
    await flush();
    expect(pushed.map(({ item, position }) => [item.id, metricsOf(item), position.seq])).toEqual([
      ['seq:2', undefined, 2],
    ]);
    expect(refreshed.map((item) => [item.id, item.data, metricsOf(item)])).toEqual([
      ['seq:2', { text: 'done' }, TURN_METRICS],
    ]);
  });

  test('这一轮没有能挂的条目时什么都不推', async () => {
    const { port, session } = await setUp();
    port.appendRow(AGENT, { type: 'user_message', text: 'hi' });
    const feed = await session.timelines.acquire(AGENT);
    const { pushed, refreshed, subscriber } = collector();
    await feed.subscribe(undefined, subscriber);
    port.completeTurn(AGENT, TURN_METRICS);
    await flush();
    expect([pushed, refreshed]).toEqual([[], []]);
  });

  test('之后再订、再拉历史，同一条上是同样的统计', async () => {
    const { port, session } = await setUp();
    port.appendRow(AGENT, { type: 'user_message', text: 'hi' });
    port.appendRow(AGENT, { type: 'assistant_message', text: 'done' });
    port.completeTurn(AGENT, TURN_METRICS);
    const feed = await session.timelines.acquire(AGENT);
    const opening = await feed.subscribe(undefined, collector().subscriber);
    const page = await session.fetchTimeline(AGENT, { direction: 'tail' });
    for (const items of [opening.page.items, page.items]) {
      expect(items.map((item) => [item.id, metricsOf(item)])).toEqual([
        ['seq:1', undefined],
        ['seq:2', TURN_METRICS],
      ]);
    }
  });

  test('还在拉最后一页时跑完的回合：统计跟着拉回来的那一页走，不另推', async () => {
    const { port, session } = await setUp();
    port.appendRow(AGENT, { type: 'assistant_message', text: 'done' });
    const acquiring = session.timelines.acquire(AGENT);
    port.completeTurn(AGENT, TURN_METRICS);
    const feed = await acquiring;
    const { pushed, refreshed, subscriber } = collector();
    const opening = await feed.subscribe(undefined, subscriber);
    await flush();
    expect(opening.page.items.map((item) => metricsOf(item))).toEqual([TURN_METRICS]);
    expect([pushed, refreshed]).toEqual([[], []]);
  });

  test('断线期间跑完的回合：带游标重订时那一条重新给一次，更后面的游标就不给了', async () => {
    const { port, session } = await setUp();
    port.appendRow(AGENT, { type: 'user_message', text: 'hi' });
    port.appendRow(AGENT, { type: 'assistant_message', text: 'done' });
    const feed = await session.timelines.acquire(AGENT);
    port.completeTurn(AGENT, TURN_METRICS);
    await flush();
    const missedStamp = await feed.subscribe({ epoch: 'epoch-1', seq: 2 }, collector().subscriber);
    expect(missedStamp.mode).toBe('changes');
    expect(missedStamp.page.items.map((item) => [item.id, metricsOf(item)])).toEqual([
      ['seq:2', TURN_METRICS],
    ]);
    port.appendRow(AGENT, { type: 'user_message', text: 'next' }, { turnId: 'turn-2' });
    await flush();
    const upToDate = await feed.subscribe({ epoch: 'epoch-1', seq: 3 }, collector().subscriber);
    expect(upToDate.page.items).toEqual([]);
  });

  test('补缺口时拉回来的行带着统计的，照样挂在那一条上', async () => {
    const { port, session } = await setUp();
    const feed = await session.timelines.acquire(AGENT);
    const { pushed, subscriber } = collector();
    await feed.subscribe(undefined, subscriber);
    port.appendRow(AGENT, { type: 'assistant_message', text: 'done' }, { shouldDeliver: false });
    port.completeTurn(AGENT, TURN_METRICS, { shouldDeliver: false });
    port.restoreTimeline(AGENT);
    await flush();
    expect(pushed.map(({ item }) => [item.id, metricsOf(item)])).toEqual([['seq:1', TURN_METRICS]]);
  });
});

// 两轮对话：第 1、2 行是第一轮，第 3、4 行是第二轮
function twoTurns(port: FakeEnginePort) {
  port.appendRow(AGENT, { type: 'user_message', text: '一', clientMessageId: 'm-1' });
  port.appendRow(AGENT, { type: 'assistant_message', text: '答一' });
  port.appendRow(
    AGENT,
    { type: 'user_message', text: '二', clientMessageId: 'm-2' },
    { turnId: 'turn-2' },
  );
  port.appendRow(AGENT, { type: 'assistant_message', text: '答二' }, { turnId: 'turn-2' });
}

describe('撤回', () => {
  test('撤掉对话：订阅方收到 retire，位置是这条退役自己占的 seq；之后拉历史、再订都没有被撤掉的条目', async () => {
    const { port, session } = await setUp();
    twoTurns(port);
    const feed = await session.timelines.acquire(AGENT);
    const { pushed, retired, subscriber } = collector();
    await feed.subscribe(undefined, subscriber);
    await session.rewind(AGENT, { messageId: 'm-2', mode: 'conversation' });
    await flush();
    expect(port.calls).toContain(`rewind ${AGENT} m-2 conversation`);
    expect(retired).toEqual([{ fromSeq: 3, seq: 5 }]);
    expect(pushed).toEqual([]);
    const page = await session.fetchTimeline(AGENT, { direction: 'tail' });
    const reopened = await feed.subscribe(undefined, collector().subscriber);
    for (const items of [page.items, reopened.page.items]) {
      expect(items.map((item) => item.id)).toEqual(['seq:1', 'seq:2']);
    }
    expect(reopened.position.seq).toBe(5);
    port.appendRow(AGENT, { type: 'user_message', text: '三' }, { turnId: 'turn-3' });
    await flush();
    expect(pushed.map(({ item, position }) => [item.id, position.seq])).toEqual([['seq:6', 6]]);
  });

  test('只把文件改回去：对话不动，条目流没有变化', async () => {
    const { port, session } = await setUp();
    twoTurns(port);
    const feed = await session.timelines.acquire(AGENT);
    const { retired, subscriber, resets } = collector();
    await feed.subscribe(undefined, subscriber);
    await session.rewind(AGENT, { messageId: 'm-2', mode: 'files' });
    await flush();
    expect(port.calls).toContain(`rewind ${AGENT} m-2 files`);
    expect([retired, resets()]).toEqual([[], 0]);
  });

  test('带着撤回之前的游标来订：回整份并写明 cursor-expired；撤回之后的游标照常只补缺的', async () => {
    const { port, session } = await setUp();
    twoTurns(port);
    const feed = await session.timelines.acquire(AGENT);
    port.retireFrom(AGENT, 3);
    await flush();
    const stale = await feed.subscribe({ epoch: 'epoch-1', seq: 4 }, collector().subscriber);
    expect([stale.mode, stale.reason, stale.page.reset]).toEqual([
      'snapshot',
      'cursor-expired',
      true,
    ]);
    expect(stale.page.items.map((item) => item.id)).toEqual(['seq:1', 'seq:2']);
    const current = await feed.subscribe({ epoch: 'epoch-1', seq: 5 }, collector().subscriber);
    expect([current.mode, current.page.items]).toEqual(['changes', []]);
  });

  test('重新载入以后也认得：最后一页带着的退役照样让更早的游标过期', async () => {
    const { port, session } = await setUp();
    twoTurns(port);
    port.retireFrom(AGENT, 3);
    const feed = await session.timelines.acquire(AGENT);
    const stale = await feed.subscribe({ epoch: 'epoch-1', seq: 4 }, collector().subscriber);
    expect([stale.mode, stale.reason]).toEqual(['snapshot', 'cursor-expired']);
    expect(stale.position.seq).toBe(5);
  });

  test('断线期间撤回过：恢复以后补上，该少的少掉，之后新来的照常接上', async () => {
    const { port, session } = await setUp();
    twoTurns(port);
    const feed = await session.timelines.acquire(AGENT);
    const { pushed, retired, subscriber } = collector();
    await feed.subscribe(undefined, subscriber);
    port.retireFrom(AGENT, 3, { shouldDeliver: false });
    port.appendRow(
      AGENT,
      { type: 'user_message', text: '重说' },
      { turnId: 'turn-3', shouldDeliver: false },
    );
    port.restoreTimeline(AGENT);
    await flush();
    expect(retired).toEqual([{ fromSeq: 3, seq: 5 }]);
    expect(pushed.map(({ item, position }) => [item.id, position.seq])).toEqual([['seq:6', 6]]);
    const reopened = await feed.subscribe(undefined, collector().subscriber);
    expect(reopened.page.items.map((item) => item.id)).toEqual(['seq:1', 'seq:2', 'seq:6']);
  });

  test('还在拉最后一页时撤回的：拉回来的已经是撤回之后的，不重复应用', async () => {
    const { port, session } = await setUp();
    twoTurns(port);
    const acquiring = session.timelines.acquire(AGENT);
    port.retireFrom(AGENT, 3);
    const feed = await acquiring;
    const { retired, subscriber } = collector();
    const opening = await feed.subscribe(undefined, subscriber);
    await flush();
    expect(opening.page.items.map((item) => item.id)).toEqual(['seq:1', 'seq:2']);
    expect(retired).toEqual([]);
  });

  test('正在跑也照交给引擎（引擎自己先停掉这一轮）', async () => {
    const { port, session } = await setUp();
    twoTurns(port);
    port.updateAgent(AGENT, { status: 'running' });
    await session.rewind(AGENT, { messageId: 'm-2', mode: 'both' });
    expect(port.calls).toContain(`rewind ${AGENT} m-2 both`);
  });

  test('这个 CLI 不支持的那一种回 CONFLICT（unsupported），不交给引擎', async () => {
    const { port, session } = await setUp();
    port.updateAgent(AGENT, { capabilities: { supportsRewindConversation: true } });
    const attempt = session.rewind(AGENT, { messageId: 'm-2', mode: 'files' });
    await expectCode(attempt, 'CONFLICT');
    await expect(attempt).rejects.toMatchObject({ details: { reason: 'unsupported' } });
    expect(port.calls.filter((entry) => entry.startsWith('rewind'))).toEqual([]);
  });

  test('引擎没撤成回 CONFLICT（rejected），引擎的错误文字只进日志', async () => {
    const { port, session } = await setUp();
    twoTurns(port);
    port.rewindFailure = 'engine refuses to rewind';
    const attempt = session.rewind(AGENT, { messageId: 'm-2', mode: 'conversation' });
    await expectCode(attempt, 'CONFLICT');
    await expect(attempt).rejects.toMatchObject({ details: { reason: 'rejected' } });
    await expect(attempt).rejects.not.toMatchObject({
      message: expect.stringContaining('engine refuses'),
    });
    expect(logs.some((line) => line.includes('没撤成'))).toBe(true);
  });
});

function sinkRecorder() {
  const events: unknown[] = [];
  const positions: (Cursor | undefined)[] = [];
  const refreshes: unknown[] = [];
  return {
    events,
    positions,
    refreshes,
    sink: {
      push: (event: unknown, position?: Cursor) => {
        events.push(event);
        positions.push(position);
      },
      refresh: (event: unknown) => refreshes.push(event),
      reset: () => undefined,
    },
  };
}

const call = { clientId: clientIdSchema.parse('test-client'), signal: createCancellation().signal };

/** 服务的实现从哪拿会话：测试里一直是这一个。 */
function sourceOf(session: EngineSession): SessionSource {
  return { session: () => Promise.resolve(session) };
}

describe('服务的实现', () => {
  test('对话列表照引擎默认不列已归档的：变成归档推 remove；要已归档的时照列', async () => {
    const { port, session } = await setUp();
    const agents = agentsImplementation(sourceOf(session));
    const args = agentsContract.topics.list.args.parse({});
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
    const withArchived = agentsContract.topics.list.args.parse({
      filter: { includeArchived: true },
    });
    const archived = await agents.topics.list(withArchived, { cursor: undefined }, sink);
    expect(archived.opening.data.items.map((agent) => agent.id)).toEqual([AGENT]);
  });

  test('条目流和排队的话题经共用的那一份推送', async () => {
    const { port, session } = await setUp();
    const agents = agentsImplementation(sourceOf(session));
    const args = agentsContract.topics.timeline.args.parse({ agentId: AGENT });
    const timeline = sinkRecorder();
    const opened = await agents.topics.timeline(args, { cursor: undefined }, timeline.sink);
    port.appendRow(AGENT, { type: 'error', message: 'x' });
    await flush();
    expect(timeline.events).toEqual([
      { kind: 'item', item: expect.objectContaining({ kind: 'error' }) },
    ]);
    expect(opened.opening.position).toEqual({ epoch: 'epoch-1', seq: 0 });
    port.appendRow(AGENT, { type: 'assistant_message', text: 'done' });
    port.completeTurn(AGENT, TURN_METRICS);
    await flush();
    expect(timeline.refreshes).toEqual([
      { kind: 'item', item: expect.objectContaining({ id: 'seq:2', turnMetrics: TURN_METRICS }) },
    ]);
    expect(timeline.events).toHaveLength(2);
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
    const workspaces = workspacesImplementation(sourceOf(session));
    const opened = await workspaces.methods.open({ path: '/tmp/other' }, call);
    const args = workspacesContract.topics.list.args.parse({ ids: [opened.id] });
    const subscription = await workspaces.topics.list(
      args,
      { cursor: undefined },
      sinkRecorder().sink,
    );
    expect(subscription.opening).toMatchObject({
      mode: 'snapshot',
      data: { items: [{ path: '/tmp/other' }] },
    });
  });
});

describe('改名、恢复归档、重开、清除未读', () => {
  test('改名原样交给引擎，改完经对话列表看到新标题', async () => {
    const { port, session } = await setUp();
    await session.rename(AGENT, '新标题');
    expect(port.calls).toContain(`rename ${AGENT} 新标题`);
    expect(session.agents.get(AGENT)?.title).toBe('新标题');
  });

  test('恢复归档：没归档时原样返回、不发请求；归档了才交给引擎，回恢复后的对话', async () => {
    const { port, session } = await setUp();
    await expect(session.unarchive(AGENT)).resolves.toMatchObject({ id: AGENT, archivedAt: null });
    expect(port.calls.filter((entry) => entry.startsWith('refresh'))).toEqual([]);
    port.updateAgent(AGENT, { archivedAt: '2026-12-04T00:00:01.000Z' });
    await expect(session.unarchive(AGENT)).resolves.toMatchObject({ archivedAt: null });
    expect(port.calls).toContain(`refresh ${AGENT}`);
  });

  test('重开：不管有没有归档都交给引擎，回重开后的对话', async () => {
    const { port, session } = await setUp();
    port.updateAgent(AGENT, { status: 'running' });
    await expect(session.reload(AGENT)).resolves.toMatchObject({ status: 'idle' });
    port.updateAgent(AGENT, { archivedAt: '2026-12-04T00:00:01.000Z' });
    await expect(session.reload(AGENT)).resolves.toMatchObject({ archivedAt: null });
    expect(port.calls.filter((entry) => entry === `refresh ${AGENT}`)).toHaveLength(2);
  });

  test('清除未读：之后对话的 requiresAttention 为假', async () => {
    const { port, session } = await setUp();
    port.updateAgent(AGENT, { requiresAttention: true, attentionReason: 'finished' });
    await session.clearAttention(AGENT);
    expect(session.agents.get(AGENT)).toMatchObject({
      requiresAttention: false,
      attentionReason: null,
    });
  });
});

describe('标回未读（需求 0159）', () => {
  test('看过的对话标回未读：推出去的对话亮未读，原因「跑完了」，时刻是标的时刻；记进插件私有目录', async () => {
    const { session, marksFile } = await setUp();
    await session.markUnread(AGENT);
    expect(session.agents.get(AGENT)).toMatchObject({
      requiresAttention: true,
      attentionReason: 'finished',
    });
    const saved: unknown = JSON.parse(await readFile(marksFile, 'utf8'));
    expect(saved).toMatchObject({ version: 1, marks: { [AGENT]: expect.any(String) } });
  });

  test('清除未读把这一层也去掉；引擎没有新快照也推一次没亮的', async () => {
    const { session } = await setUp();
    await session.markUnread(AGENT);
    await session.clearAttention(AGENT);
    expect(session.agents.get(AGENT)).toMatchObject({ requiresAttention: false });
    await expect(session.getAgent(AGENT)).resolves.toMatchObject({ requiresAttention: false });
  });

  test('对话又跑起来，标记就作废：跑完回到看过的样子不亮（之后的未读是引擎自己标的）', async () => {
    const { port, session } = await setUp();
    await session.markUnread(AGENT);
    port.updateAgent(AGENT, { status: 'running' });
    await expect.poll(() => session.agents.get(AGENT)?.requiresAttention).toBe(false);
    port.updateAgent(AGENT, { status: 'idle' });
    await expect.poll(() => session.agents.get(AGENT)?.status).toBe('idle');
    expect(session.agents.get(AGENT)?.requiresAttention).toBe(false);
  });

  test('写记录的时候对话跑起来了：推出去的是写完以后再取的那份，不拿开头的旧样子盖掉', async () => {
    const { port, session, unreadMarks } = await setUp();
    const add = unreadMarks.add.bind(unreadMarks);
    vi.spyOn(unreadMarks, 'add').mockImplementation(async (agentId, markedAt) => {
      port.updateAgent(AGENT, { status: 'running' });
      await add(agentId, markedAt);
    });
    await session.markUnread(AGENT);
    expect(session.agents.get(AGENT)).toMatchObject({
      status: 'running',
      requiresAttention: false,
    });
  });

  test('引擎删了对话，标记一起去掉；整份对话推来时，只有确实是全部才去掉不在里面的', async () => {
    const { port, session, unreadMarks, marksFile } = await setUp();
    const savedMarks = async () => {
      await unreadMarks.remove('nobody');
      return z
        .object({ marks: z.record(z.string(), z.string()) })
        .parse(JSON.parse(await readFile(marksFile, 'utf8'))).marks;
    };
    await session.markUnread(AGENT);
    await unreadMarks.add('gone-from-engine', '2026-12-09T01:00:00.000Z');
    port.resendAgentList(false);
    expect(Object.keys(await savedMarks()).toSorted()).toEqual(
      [AGENT, 'gone-from-engine'].toSorted(),
    );
    port.resendAgentList(true);
    expect(Object.keys(await savedMarks())).toEqual([AGENT]);
    port.deleteAgent(AGENT);
    expect(await savedMarks()).toEqual({});
    expect(session.agents.get(AGENT)).toBeUndefined();
  });

  test('归档了，标记就作废：恢复归档以后不亮', async () => {
    const { port, session } = await setUp();
    await session.markUnread(AGENT);
    port.updateAgent(AGENT, { archivedAt: '2026-12-04T00:00:01.000Z' });
    await expect.poll(() => session.agents.get(AGENT)?.archivedAt).not.toBeNull();
    port.updateAgent(AGENT, { archivedAt: null });
    await expect.poll(() => session.agents.get(AGENT)?.archivedAt).toBeNull();
    expect(session.agents.get(AGENT)?.requiresAttention).toBe(false);
  });

  test('引擎自己标了未读，标记就作废：引擎的未读清掉以后不再亮', async () => {
    const { port, session } = await setUp();
    await session.markUnread(AGENT);
    port.updateAgent(AGENT, { requiresAttention: true, attentionReason: 'error', status: 'error' });
    await expect.poll(() => session.agents.get(AGENT)?.attentionReason).toBe('error');
    port.updateAgent(AGENT, { requiresAttention: false, attentionReason: null });
    await expect.poll(() => session.agents.get(AGENT)?.attentionReason).toBeNull();
    expect(session.agents.get(AGENT)?.requiresAttention).toBe(false);
  });

  test('在跑、本来就未读、要输入、已归档的不能标：回 CONFLICT', async () => {
    const { port, session } = await setUp();
    port.updateAgent(AGENT, { status: 'running' });
    await expectCode(session.markUnread(AGENT), 'CONFLICT');
    port.updateAgent(AGENT, { status: 'idle', requiresAttention: true });
    await expectCode(session.markUnread(AGENT), 'CONFLICT');
    port.updateAgent(AGENT, { requiresAttention: false, archivedAt: '2026-12-04T00:00:01.000Z' });
    await expectCode(session.markUnread(AGENT), 'CONFLICT');
    await expectCode(session.markUnread('missing-agent'), 'NOT_FOUND');
    expect(port.calls.filter((entry) => entry.includes('markUnread'))).toEqual([]);
  });
});

describe('改设置', () => {
  test('一个请求交给引擎，带着 expectedProvider；回改完的对话', async () => {
    const { port, session } = await setUp();
    const input = { expectedProvider: 'claude', model: 'opus', thinkingOptionId: 'high' };
    await expect(session.applyConfig(AGENT, input)).resolves.toMatchObject({
      model: 'opus',
      thinkingOptionId: 'high',
      currentModeId: 'default',
    });
    expect(port.calls.filter((entry) => entry.startsWith('applyConfig'))).toEqual([
      `applyConfig ${AGENT} ${JSON.stringify(input)}`,
    ]);
  });

  test('被拒以后按对话的状态分：提供方变了、归档了回 CONFLICT，什么都没改；引擎的错误文字只进日志', async () => {
    const { port, session } = await setUp();
    const rejected = session.applyConfig(AGENT, { expectedProvider: 'codex', model: 'gpt' });
    await expectCode(rejected, 'CONFLICT');
    await expect(rejected).rejects.not.toThrow(/Agent provider changed/);
    expect(port.agents.get(AGENT)?.model).toBeNull();
    expect(logs.some((line) => line.includes('改设置'))).toBe(true);
    port.updateAgent(AGENT, { archivedAt: '2026-12-04T00:00:01.000Z' });
    await expectCode(
      session.applyConfig(AGENT, { expectedProvider: 'claude', model: 'x' }),
      'CONFLICT',
    );
  });

  test('提供方不接受这个值回 INVALID_INPUT；照引擎不回滚，前面那步已经改了', async () => {
    const { port, session } = await setUp();
    const input = { expectedProvider: 'claude', model: 'opus', modeId: 'nonexistent' };
    await expectCode(session.applyConfig(AGENT, input), 'INVALID_INPUT');
    expect(port.agents.get(AGENT)?.model).toBe('opus');
  });

  test('被拒时对话已经没了回 NOT_FOUND', async () => {
    const { port, session } = await setUp();
    port.applyConfig = async (agentId) => {
      port.agents.delete(agentId);
      throw new Error(`Agent not found: ${agentId}`);
    };
    await expectCode(
      session.applyConfig(AGENT, { expectedProvider: 'claude', modeId: 'default' }),
      'NOT_FOUND',
    );
    expect(port.agents.has(AGENT)).toBe(false);
  });
});

function queuedItem(id: string, state: 'queued' | 'dispatching' = 'queued') {
  return { id, enqueuedAt: '2026-12-04T00:00:00.000Z', text: `text ${id}`, held: false, state };
}

describe('排队的撤回和提前', () => {
  test('撤回回撤回的那一条，按协议的排队消息翻好（发送方不往外送）', async () => {
    const { port, session } = await setUp();
    port.setQueue(AGENT, [queuedItem('q1'), queuedItem('q2')]);
    await expect(session.withdrawQueued(AGENT, 'q2')).resolves.toEqual(queuedItem('q2'));
    expect(port.calls).toContain(`withdrawQueued ${AGENT} q2`);
  });

  test('撤回、提前：没有这一条回 NOT_FOUND，已经在发了回 CONFLICT', async () => {
    const { port, session } = await setUp();
    port.setQueue(AGENT, [queuedItem('q1', 'dispatching'), queuedItem('q2')]);
    await expectCode(session.withdrawQueued(AGENT, 'q9'), 'NOT_FOUND');
    await expectCode(session.withdrawQueued(AGENT, 'q1'), 'CONFLICT');
    await expectCode(session.promoteQueued(AGENT, 'q9', 'steer'), 'NOT_FOUND');
    await expectCode(session.promoteQueued(AGENT, 'q1', 'steer'), 'CONFLICT');
    await expect(session.withdrawQueued(AGENT, 'q2')).resolves.toEqual(queuedItem('q2'));
  });

  test('提前：运行中怎么办原样交给引擎', async () => {
    const { port, session } = await setUp();
    port.setQueue(AGENT, [queuedItem('q1'), queuedItem('q2')]);
    await session.promoteQueued(AGENT, 'q2', 'interrupt');
    expect(port.calls).toContain(`promoteQueued ${AGENT} q2 interrupt`);
  });
});

describe('对话不存在', () => {
  test('每个新方法都回 NOT_FOUND，不交给引擎', async () => {
    const { port, session } = await setUp();
    const attempts = [
      session.rename(OTHER, 't'),
      session.unarchive(OTHER),
      session.reload(OTHER),
      session.applyConfig(OTHER, { expectedProvider: 'claude', model: 'x' }),
      session.clearAttention(OTHER),
      session.withdrawQueued(OTHER, 'q1'),
      session.promoteQueued(OTHER, 'q1', 'steer'),
      session.stopBackgroundWork(OTHER, 'bg-1'),
      session.rewind(OTHER, { messageId: 'm-1', mode: 'conversation' }),
    ];
    for (const attempt of attempts) {
      await expectCode(attempt, 'NOT_FOUND');
    }
    expect(port.calls.filter((entry) => entry.includes(OTHER))).toEqual([]);
  });
});

describe('私有目录', () => {
  test('不带目录新建：建 private/<agentId>/（0700），按真实路径开成私有目录，在里面建对话', async () => {
    const { port, session, privateRoot } = await setUp();
    const created = await session.createAgent({ agentId: OTHER, provider: 'claude', message });
    const directory = await realpath(join(privateRoot, OTHER));
    expect(created.cwd).toBe(directory);
    expect(session.workspaces.get(created.workspaceId)).toMatchObject({
      path: directory,
      name: OTHER,
      kind: 'private',
    });
    for (const path of [privateRoot, directory]) {
      expect((await stat(path)).mode & FILE_MODE_BITS).toBe(PRIVATE_DIRECTORY_MODE);
    }
    expect(port.calls).toContain(`openWorkspace ${directory}`);
  });

  test('重放同一个 agentId：只有一个私有目录、一个目录、一个对话', async () => {
    const { port, session } = await setUp();
    const input = { agentId: OTHER, provider: 'claude', message };
    const first = await session.createAgent(input);
    const replayed = await session.createAgent(input);
    expect(replayed).toEqual(first);
    const privateWorkspaces = session.workspaces.filter(
      (workspace) => workspace.kind === 'private',
    );
    expect(privateWorkspaces).toHaveLength(1);
    expect(port.agents.size).toBe(2);
  });

  test('项目目录的种类是 project；私有目录的根本身不算私有目录', async () => {
    const { session, privateRoot } = await setUp();
    expect(session.workspaces.get('wks_1')?.kind).toBe('project');
    const root = await session.openWorkspace(await realpath(privateRoot));
    expect(root.kind).toBe('project');
  });

  test('对话 id 会跳出私有目录的根时不建', async () => {
    const { session } = await setUp();
    await expect(
      session.createAgent({ agentId: '../escape', provider: 'claude', message }),
    ).rejects.toThrow(/私有目录/);
  });
});

const SUB_1 = { parentAgentId: AGENT, subagentId: 'sub-1' };

describe('子 agent', () => {
  const subagentArgs = agentsContract.topics.subagentTimeline.args.parse({
    agentId: AGENT,
    subagentId: 'sub-1',
  });

  test('列表的话题：开场是这个对话现在的子 agent，之后推变化；对话不存在回 NOT_FOUND', async () => {
    const { port, session } = await setUp();
    const agents = agentsImplementation(sourceOf(session));
    port.putSubagent(fakeSubagent(AGENT, 'sub-1'));
    const args = agentsContract.topics.subagents.args.parse({ agentId: AGENT });
    const { events, sink } = sinkRecorder();
    const opened = await agents.topics.subagents(args, { cursor: undefined }, sink);
    expect(opened.opening).toMatchObject({ mode: 'snapshot', data: { items: [{ id: 'sub-1' }] } });
    port.putSubagent(fakeSubagent(AGENT, 'sub-1', { status: 'failed' }));
    expect(events).toEqual([
      { kind: 'upsert', subagent: expect.objectContaining({ status: 'failed' }) },
    ]);
    opened.dispose();
    const missing = agentsContract.topics.subagents.args.parse({ agentId: OTHER });
    await expectCode(agents.topics.subagents(missing, { cursor: undefined }, sink), 'NOT_FOUND');
  });

  test('过程的话题：开场是最后一页，之后一行行来的照引擎的规则原地合进去', async () => {
    const { port, session } = await setUp();
    const agents = agentsImplementation(sourceOf(session));
    port.putSubagent(fakeSubagent(AGENT, 'sub-1'));
    port.appendSubagentRow(SUB_1, { type: 'user_message', text: '查一下' });
    const { events, positions, sink } = sinkRecorder();
    const opened = await agents.topics.subagentTimeline(subagentArgs, { cursor: undefined }, sink);
    expect(opened.opening.data.items.map((item) => [item.kind, item.data])).toEqual([
      ['message.user', { text: '查一下', messageId: null }],
    ]);
    port.appendSubagentRow(SUB_1, { type: 'assistant_message', text: '查' });
    port.appendSubagentRow(SUB_1, { type: 'assistant_message', text: '到了' });
    await flush();
    expect(events).toEqual([
      { kind: 'item', item: expect.objectContaining({ id: 'seq:2', data: { text: '查' } }) },
      { kind: 'item', item: expect.objectContaining({ id: 'seq:2', data: { text: '查到了' } }) },
    ]);
    expect(positions.map((position) => position?.seq)).toEqual([2, 3]);
    opened.dispose();
  });

  test('过程接不上（跳号）：整段重来，订阅方收到 reset，带游标重订时只补缺的，不丢也不重复', async () => {
    const { port, session } = await setUp();
    port.putSubagent(fakeSubagent(AGENT, 'sub-1'));
    port.appendSubagentRow(SUB_1, { type: 'user_message', text: '查一下' });
    const feed = await session.subagentTimelines.acquire({ agentId: AGENT, subagentId: 'sub-1' });
    const first = collector();
    await feed.subscribe(undefined, first.subscriber);
    port.appendSubagentRow(
      SUB_1,
      { type: 'assistant_message', text: '漏掉的' },
      { shouldDeliver: false },
    );
    port.appendSubagentRow(SUB_1, { type: 'reasoning', text: '想想' });
    await flush();
    expect(first.resets()).toBe(1);
    expect(port.calls.filter((entry) => entry.startsWith('fetchSubagentTimeline'))).toHaveLength(2);
    const again = await feed.subscribe({ epoch: 'sub-epoch', seq: 1 }, collector().subscriber);
    expect([again.mode, again.page.items.map((item) => item.id)]).toEqual([
      'changes',
      ['seq:2', 'seq:3'],
    ]);
  });

  test('拉一页过程：按引擎合好的页翻成条目；没有这个子 agent、没有这个对话都回 NOT_FOUND', async () => {
    const { port, session } = await setUp();
    port.putSubagent(fakeSubagent(AGENT, 'sub-1'));
    port.appendSubagentRow(SUB_1, { type: 'assistant_message', text: 'a' });
    port.appendSubagentRow(SUB_1, { type: 'assistant_message', text: 'b' });
    const page = await session.fetchSubagentTimeline(
      { agentId: AGENT, subagentId: 'sub-1' },
      { direction: 'tail' },
    );
    expect(page.items.map((item) => [item.id, item.data, item.provider])).toEqual([
      ['seq:1', { text: 'ab' }, 'claude'],
    ]);
    await expectCode(
      session.fetchSubagentTimeline({ agentId: AGENT, subagentId: 'sub-9' }, { direction: 'tail' }),
      'NOT_FOUND',
    );
    await expectCode(
      session.fetchSubagentTimeline({ agentId: OTHER, subagentId: 'sub-1' }, { direction: 'tail' }),
      'NOT_FOUND',
    );
    const agents = agentsImplementation(sourceOf(session));
    const missing = agentsContract.topics.subagentTimeline.args.parse({
      agentId: AGENT,
      subagentId: 'sub-9',
    });
    await expectCode(
      agents.topics.subagentTimeline(missing, { cursor: undefined }, sinkRecorder().sink),
      'NOT_FOUND',
    );
  });
});

describe('分叉', () => {
  const chatHistory = {
    kind: 'chatHistory' as const,
    title: 'Chat history',
    text: '<chat-history-summary>两轮</chat-history-summary>',
    itemCount: 4,
    sourceAgentId: agentIdSchema.parse(AGENT),
  };

  test('取一段历史：交给引擎，带着边界；回 chatHistory，来源是这个对话', async () => {
    const { port, session } = await setUp();
    await expect(session.forkContext(AGENT, { epoch: 'epoch-1', seq: 6 })).resolves.toEqual(
      chatHistory,
    );
    await session.forkContext(AGENT, undefined);
    expect(port.calls.filter((entry) => entry.startsWith('forkContext'))).toEqual([
      `forkContext ${AGENT} epoch-1:6`,
      `forkContext ${AGENT} now`,
    ]);
  });

  test('引擎取不到、或者没给附件：回 CONFLICT（rejected），引擎的错误文字只进日志；对话不存在回 NOT_FOUND', async () => {
    const { port, session } = await setUp();
    port.forkContextFailure = 'Selected timeline position is no longer available.';
    const failing = session.forkContext(AGENT, { epoch: 'epoch-1', seq: 99 });
    await expectCode(failing, 'CONFLICT');
    await expect(failing).rejects.toMatchObject({ details: { reason: 'rejected' } });
    await expect(failing).rejects.not.toMatchObject({
      message: expect.stringContaining('no longer available'),
    });
    expect(logs.some((line) => line.includes('分叉'))).toBe(true);
    port.forkContextFailure = undefined;
    port.forkContextAttachment = null;
    await expectCode(session.forkContext(AGENT, undefined), 'CONFLICT');
    await expectCode(session.forkContext(OTHER, undefined), 'NOT_FOUND');
  });

  test('建对话、发消息、换提供方：消息带的附件原样交给引擎', async () => {
    const { port, session } = await setUp();
    const withHistory = { ...message, attachments: [chatHistory] };
    await session.createAgent({
      agentId: OTHER,
      workspaceId: 'wks_1',
      provider: 'claude',
      message: withHistory,
    });
    await session.send(AGENT, withHistory, 'interrupt');
    await session.switchProvider(AGENT, {
      provider: 'codex',
      message: withHistory,
      shouldQueue: false,
    });
    expect(port.sentMessages.map((sent) => sent.attachments)).toEqual([
      [chatHistory],
      [chatHistory],
      [chatHistory],
    ]);
  });

  test('服务的实现：forkContext 回 { attachment }', async () => {
    const { session } = await setUp();
    const agents = agentsImplementation(sourceOf(session));
    const input = agentsContract.methods.forkContext.input.parse({ agentId: AGENT });
    await expect(agents.methods.forkContext(input, call)).resolves.toEqual({
      attachment: chatHistory,
    });
  });
});

describe('附件', () => {
  test('把这台电脑上的文件交给引擎存一份：图片当图片、别的当文件，名字、路径是引擎存下的', async () => {
    const { port, session } = await setUp();
    const image = join(temporaryRoot, 'shot.png');
    const notes = join(temporaryRoot, 'notes.md');
    await writeFile(image, Buffer.from([1, 2, 3]));
    await writeFile(notes, '# 笔记');
    await expect(session.uploadAttachment({ kind: 'path', path: image })).resolves.toEqual({
      kind: 'uploadedFile',
      role: 'image',
      id: 'upload_1',
      name: 'shot.png',
      mimeType: 'image/png',
      size: 3,
      path: '/fake-engine/uploads/upload_1/shot.png',
    });
    await expect(session.uploadAttachment({ kind: 'path', path: notes })).resolves.toMatchObject({
      role: 'file',
      mimeType: 'text/markdown',
      name: 'notes.md',
    });
    expect([...(port.uploads[0]?.bytes ?? [])]).toEqual([1, 2, 3]);
  });

  test('粘贴来的 base64：解出来交给引擎', async () => {
    const { port, session } = await setUp();
    const data = Buffer.from('图').toString('base64');
    await expect(
      session.uploadAttachment({ kind: 'data', name: 'paste.webp', mimeType: 'image/webp', data }),
    ).resolves.toMatchObject({ role: 'image', name: 'paste.webp' });
    expect(Buffer.from(port.uploads[0]?.bytes ?? []).toString()).toBe('图');
  });

  test('引擎没存下：CONFLICT（rejected），引擎的错误文字只进日志；读不了文件的错误原样回', async () => {
    const { port, session } = await setUp();
    port.uploadFailure = 'Upload size mismatch';
    const data = Buffer.from('x').toString('base64');
    const failing = session.uploadAttachment({
      kind: 'data',
      name: 'a.txt',
      mimeType: 'text/plain',
      data,
    });
    await expectCode(failing, 'CONFLICT');
    await expect(failing).rejects.toMatchObject({ details: { reason: 'rejected' } });
    await expect(failing).rejects.not.toMatchObject({
      message: expect.stringContaining('mismatch'),
    });
    expect(logs.some((line) => line.includes('存'))).toBe(true);
    await expectCode(
      session.uploadAttachment({ kind: 'path', path: join(temporaryRoot, 'gone.png') }),
      'NOT_FOUND',
    );
  });

  test('看图：只读引擎上传目录里的文件；服务的实现原样回 { data, mimeType }', async () => {
    const { session, uploadsRoot } = await setUp();
    const agents = agentsImplementation(sourceOf(session));
    const stored = join(uploadsRoot, 'upload_1', 'shot.png');
    await mkdir(join(uploadsRoot, 'upload_1'), { recursive: true });
    await writeFile(stored, Buffer.from([5]));
    const input = agentsContract.methods.readUpload.input.parse({ path: stored });
    await expect(agents.methods.readUpload(input, call)).resolves.toEqual({
      data: Buffer.from([5]).toString('base64'),
      mimeType: 'image/png',
    });
    await expectCode(session.readUpload(join(temporaryRoot, 'outside.png')), 'NOT_FOUND');
  });

  test('发消息时文件按引擎的 uploaded_file 交出去；服务的实现回 { attachment }', async () => {
    const { port, session } = await setUp();
    const agents = agentsImplementation(sourceOf(session));
    const data = Buffer.from('x').toString('base64');
    const input = agentsContract.methods.uploadAttachment.input.parse({
      source: { kind: 'data', name: 'a.png', mimeType: 'image/png', data },
    });
    const { attachment } = await agents.methods.uploadAttachment(input, call);
    await session.send(AGENT, { ...message, attachments: [attachment] }, 'queue');
    expect(port.sentMessages.at(-1)?.attachments).toEqual([attachment]);
  });
});

describe('补齐方法的服务实现', () => {
  test('改名、清除未读、提前回 {}；撤回回 { item }；改设置把 agentId 之外的交给会话', async () => {
    const { port, session } = await setUp();
    const agents = agentsImplementation(sourceOf(session));
    const { methods } = agentsContract;
    port.setQueue(AGENT, [
      { id: 'q1', enqueuedAt: 'now', text: 't', held: false, state: 'queued' },
      { id: 'q2', enqueuedAt: 'now', text: 'u', held: false, state: 'queued' },
    ]);
    const renameInput = methods.rename.input.parse({ agentId: AGENT, title: '  新标题 ' });
    await expect(agents.methods.rename(renameInput, call)).resolves.toEqual({});
    expect(port.calls).toContain(`rename ${AGENT} 新标题`);
    const clearInput = methods.clearAttention.input.parse({ agentId: AGENT });
    await expect(agents.methods.clearAttention(clearInput, call)).resolves.toEqual({});
    const withdrawInput = methods.withdrawQueued.input.parse({ agentId: AGENT, messageId: 'q1' });
    await expect(agents.methods.withdrawQueued(withdrawInput, call)).resolves.toEqual({
      item: { id: 'q1', enqueuedAt: 'now', text: 't', held: false, state: 'queued' },
    });
    const promoteInput = methods.promoteQueued.input.parse({
      agentId: AGENT,
      messageId: 'q2',
      activeTurnBehavior: 'steer',
    });
    await expect(agents.methods.promoteQueued(promoteInput, call)).resolves.toEqual({});
    const configInput = methods.applyConfig.input.parse({
      agentId: AGENT,
      expectedProvider: 'claude',
      modeId: 'default',
    });
    await expect(agents.methods.applyConfig(configInput, call)).resolves.toMatchObject({
      id: AGENT,
    });
    expect(port.calls).toContain(
      `applyConfig ${AGENT} ${JSON.stringify({ expectedProvider: 'claude', modeId: 'default' })}`,
    );
  });

  test('恢复归档、重开回对话', async () => {
    const { session } = await setUp();
    const agents = agentsImplementation(sourceOf(session));
    const input = agentsContract.methods.reload.input.parse({ agentId: AGENT });
    await expect(agents.methods.unarchive(input, call)).resolves.toMatchObject({ id: AGENT });
    await expect(agents.methods.reload(input, call)).resolves.toMatchObject({ id: AGENT });
  });

  test('后台任务的话题：开场是这个对话的整份，之后推整份；停一件回 {}；对话不存在回 NOT_FOUND', async () => {
    const { port, session } = await setUp();
    const agents = agentsImplementation(sourceOf(session));
    const job = {
      id: 'bg-1',
      kind: 'shell',
      description: 'dev server',
      command: 'pnpm dev',
      startedAt: '2026-12-06T00:00:00.000Z',
      canStop: true,
    };
    port.setBackgroundWork(AGENT, [{ ...job, stopToken: 'token-1' }], { shouldDeliver: false });
    const args = agentsContract.topics.backgroundWork.args.parse({ agentId: AGENT });
    const { events, sink } = sinkRecorder();
    const opened = await agents.topics.backgroundWork(args, { cursor: undefined }, sink);
    expect(opened.opening).toEqual({ mode: 'snapshot', data: { items: [job] } });
    const stopInput = agentsContract.methods.stopBackgroundWork.input.parse({
      agentId: AGENT,
      itemId: 'bg-1',
    });
    await expect(agents.methods.stopBackgroundWork(stopInput, call)).resolves.toEqual({});
    expect(events).toEqual([{ items: [] }]);
    opened.dispose();
    port.setBackgroundWork(AGENT, [{ ...job, stopToken: 'token-1' }]);
    expect(events).toHaveLength(1);
    const missing = agentsContract.topics.backgroundWork.args.parse({ agentId: OTHER });
    twoTurns(port);
    const timelineArgs = agentsContract.topics.timeline.args.parse({ agentId: AGENT });
    const timeline = sinkRecorder();
    const feed = await agents.topics.timeline(timelineArgs, { cursor: undefined }, timeline.sink);
    const rewindInput = agentsContract.methods.rewind.input.parse({
      agentId: AGENT,
      messageId: 'm-2',
      mode: 'conversation',
    });
    await expect(agents.methods.rewind(rewindInput, call)).resolves.toEqual({});
    await flush();
    expect(timeline.events).toEqual([{ kind: 'retire', fromSeq: 3 }]);
    expect(timeline.positions).toEqual([{ epoch: 'epoch-1', seq: 5 }]);
    feed.dispose();
    await expectCode(
      agents.topics.backgroundWork(missing, { cursor: undefined }, sink),
      'NOT_FOUND',
    );
  });
});

describe('列命令', () => {
  const ENGINE_COMMANDS = [
    { name: 'compact', description: '压缩', argumentHint: '[说明]', kind: 'command' as const },
    { name: 'hello', description: '打招呼', argumentHint: '', kind: 'skill' as const },
    // 引擎自己补的那条不带 kind
    { name: 'rewind', description: '撤回', argumentHint: '[id]' },
  ];
  const COMMANDS = [
    { name: 'compact', description: '压缩', argumentHint: '[说明]', kind: 'command' },
    { name: 'hello', description: '打招呼', argumentHint: null, kind: 'skill' },
    { name: 'rewind', description: '撤回', argumentHint: '[id]', kind: 'command' },
  ];
  const CLAUDE = {
    provider: 'claude',
    status: 'ready' as const,
    models: [
      { id: 'small', label: 'Small' },
      { id: 'big', label: 'Big', isDefault: true },
    ],
  };

  test('已有的对话：没有参数提示的给 null，引擎没分类的当命令', async () => {
    const { port, session } = await setUp();
    port.commands = ENGINE_COMMANDS;
    await expect(session.listCommands(AGENT)).resolves.toEqual(COMMANDS);
    expect(port.calls).toContain(`listCommands ${AGENT}`);
  });

  test('对话不存在回 NOT_FOUND，归档的回 CONFLICT，都不问引擎', async () => {
    const { port, session } = await setUp();
    await expectCode(session.listCommands(OTHER), 'NOT_FOUND');
    port.updateAgent(AGENT, { archivedAt: '2026-12-06T00:00:00.000Z' });
    await expectCode(session.listCommands(AGENT), 'CONFLICT');
    expect(port.calls.filter((each) => each.startsWith('listCommands'))).toEqual([]);
  });

  test('引擎没列成回 UNAVAILABLE，它的错误文字只进日志', async () => {
    const { port, session } = await setUp();
    port.providers = [CLAUDE];
    port.commandsFailure = 'spawn failed: secret';
    for (const listing of [
      session.listCommands(AGENT),
      session.listDraftCommands({ provider: 'claude' }),
    ]) {
      await expectCode(listing, 'UNAVAILABLE');
      await expect(listing).rejects.not.toThrow(/secret/);
    }
    expect(logs).toContain('引擎没列出命令');
  });

  test('草稿：没选模型用默认的，选了的原样交给引擎，在选的目录里列', async () => {
    const { port, session } = await setUp();
    port.providers = [CLAUDE];
    port.commands = ENGINE_COMMANDS;
    await expect(
      session.listDraftCommands({ provider: 'claude', model: null, workspaceId: 'wks_1' }),
    ).resolves.toEqual(COMMANDS);
    await session.listDraftCommands({
      provider: 'claude',
      model: 'small',
      modeId: 'plan',
      thinkingOptionId: 'high',
      workspaceId: 'wks_1',
    });
    expect(port.draftCommandRequests).toEqual([
      { provider: 'claude', model: 'big', cwd: '/tmp/project' },
      {
        provider: 'claude',
        model: 'small',
        modeId: 'plan',
        thinkingOptionId: 'high',
        cwd: '/tmp/project',
      },
    ]);
  });

  test('草稿没选目录：在私有目录的根里列，不多开目录', async () => {
    const { port, session, privateRoot } = await setUp();
    port.providers = [CLAUDE];
    await session.listDraftCommands({ provider: 'claude' });
    expect(port.draftCommandRequests).toEqual([
      { provider: 'claude', model: 'big', cwd: await realpath(privateRoot) },
    ]);
    expect(port.workspaces.size).toBe(1);
  });

  test('草稿：没有这个提供方、被关掉、没有这个目录回 NOT_FOUND；提供方不能用回 UNAVAILABLE', async () => {
    const { port, session } = await setUp();
    port.providers = [
      CLAUDE,
      { provider: 'pi', status: 'ready', enabled: false },
      { provider: 'codex', status: 'loading' },
    ];
    await expectCode(session.listDraftCommands({ provider: 'nope' }), 'NOT_FOUND');
    await expectCode(session.listDraftCommands({ provider: 'pi' }), 'NOT_FOUND');
    await expectCode(
      session.listDraftCommands({ provider: 'claude', workspaceId: 'wks_9' }),
      'NOT_FOUND',
    );
    await expectCode(session.listDraftCommands({ provider: 'codex' }), 'UNAVAILABLE');
    expect(port.draftCommandRequests).toEqual([]);
  });

  test('草稿的命令表记 10 分钟：同一组选择再问直接回，同时问也只问引擎一次', async () => {
    const { port, session } = await setUp();
    port.providers = [CLAUDE];
    port.commands = ENGINE_COMMANDS;
    const choice = { provider: 'claude', workspaceId: 'wks_1' };
    const together = await Promise.all([
      session.listDraftCommands(choice),
      session.listDraftCommands(choice),
    ]);
    const later = await session.listDraftCommands(choice);
    expect([...together, later]).toEqual([COMMANDS, COMMANDS, COMMANDS]);
    expect(port.draftCommandRequests).toHaveLength(1);
  });

  test('草稿：选择里哪一项不一样都另问（CLI、模型、强度、模式、目录）；没选模型跟选了默认模型算同一组', async () => {
    const { port, session } = await setUp();
    port.providers = [CLAUDE, { ...CLAUDE, provider: 'codex' }];
    const choices = [
      { provider: 'claude' },
      { provider: 'codex' },
      { provider: 'claude', model: 'small' },
      { provider: 'claude', thinkingOptionId: 'high' },
      { provider: 'claude', modeId: 'plan' },
      { provider: 'claude', workspaceId: 'wks_1' },
    ];
    for (const choice of [...choices, ...choices, { provider: 'claude', model: 'big' }]) {
      await session.listDraftCommands(choice);
    }
    expect(port.draftCommandRequests).toHaveLength(choices.length);
  });

  test('草稿：提供方的样子变了（模型、模式、状态这些）就重问，照引擎自己的客户端', async () => {
    const { port, session } = await setUp();
    port.providers = [CLAUDE];
    await session.listDraftCommands({ provider: 'claude' });
    port.providers = [{ ...CLAUDE, modes: [{ id: 'plan', label: 'Plan' }] }];
    await session.listDraftCommands({ provider: 'claude' });
    expect(port.draftCommandRequests).toHaveLength(2);
  });

  test('草稿：过了 10 分钟重问', async () => {
    const { port, session } = await setUp();
    port.providers = [CLAUDE];
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      await session.listDraftCommands({ provider: 'claude' });
      vi.setSystemTime(Date.now() + DRAFT_COMMANDS_FRESH_MS - 1);
      await session.listDraftCommands({ provider: 'claude' });
      expect(port.draftCommandRequests).toHaveLength(1);
      vi.setSystemTime(Date.now() + 1);
      await session.listDraftCommands({ provider: 'claude' });
      expect(port.draftCommandRequests).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  test('草稿：没列成的不记，下次照常问', async () => {
    const { port, session } = await setUp();
    port.providers = [CLAUDE];
    port.commandsFailure = 'spawn failed';
    await expectCode(session.listDraftCommands({ provider: 'claude' }), 'UNAVAILABLE');
    port.commandsFailure = undefined;
    port.commands = ENGINE_COMMANDS;
    await expect(session.listDraftCommands({ provider: 'claude' })).resolves.toEqual(COMMANDS);
    expect(port.draftCommandRequests).toHaveLength(2);
  });

  test('草稿：同时问的两次一起没列成，拿到的是同一个 UNAVAILABLE；之后下一次照常去问', async () => {
    const { port, session } = await setUp();
    port.providers = [CLAUDE];
    port.commandsFailure = 'spawn failed';
    const [first, second] = await Promise.allSettled([
      session.listDraftCommands({ provider: 'claude' }),
      session.listDraftCommands({ provider: 'claude' }),
    ]);
    expect(first).toMatchObject({ status: 'rejected', reason: { code: 'UNAVAILABLE' } });
    expect(second).toEqual(first);
    expect(port.draftCommandRequests).toHaveLength(1);
    port.commandsFailure = undefined;
    port.commands = ENGINE_COMMANDS;
    await expect(session.listDraftCommands({ provider: 'claude' })).resolves.toEqual(COMMANDS);
    expect(port.draftCommandRequests).toHaveLength(2);
  });

  test('服务把两个方法的结果包成 { commands }', async () => {
    const { port, session } = await setUp();
    port.providers = [CLAUDE];
    port.commands = ENGINE_COMMANDS;
    const { methods } = agentsImplementation(sourceOf(session));
    const agentId = agentsContract.methods.listCommands.input.parse({ agentId: AGENT });
    await expect(methods.listCommands(agentId, call)).resolves.toEqual({ commands: COMMANDS });
    await expect(methods.listDraftCommands({ provider: 'claude' }, call)).resolves.toEqual({
      commands: COMMANDS,
    });
  });
});

describe('找目录里的文件', () => {
  test('在这个目录的路径里找，翻成协议的种类；不给条数时是 50；没有这个目录回 NOT_FOUND', async () => {
    const { port, session } = await setUp();
    port.files = [
      { path: 'src', kind: 'directory' },
      { path: 'src/app.ts', kind: 'file' },
    ];
    await expect(session.searchFiles('wks_1', { query: 'app' })).resolves.toEqual([
      { path: 'src', kind: 'dir' },
      { path: 'src/app.ts', kind: 'file' },
    ]);
    await session.searchFiles('wks_1', { query: '', limit: 7 });
    expect(port.calls.filter((each) => each.startsWith('searchFiles'))).toEqual([
      'searchFiles /tmp/project "app" 50',
      'searchFiles /tmp/project "" 7',
    ]);
    await expectCode(session.searchFiles('wks_9', { query: 'app' }), 'NOT_FOUND');
  });

  test('服务把结果包成 { items }', async () => {
    const { port, session } = await setUp();
    port.files = [{ path: 'readme.md', kind: 'file' }];
    const { methods } = workspacesImplementation(sourceOf(session));
    const input = workspacesContract.methods.searchFiles.input.parse({
      workspaceId: 'wks_1',
      query: 'read',
    });
    await expect(methods.searchFiles(input, call)).resolves.toEqual({
      items: [{ path: 'readme.md', kind: 'file' }],
    });
  });
});
