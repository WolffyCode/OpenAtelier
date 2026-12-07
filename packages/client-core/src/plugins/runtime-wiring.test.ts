// 真的 ctx.hosts（HostsService）和真的 ctx.installedPlugins（工作台运行时里的加载器）接在同一个根上：谁先建、谁等谁，
// 会不会成环、卡住（需求 0111，0112 的审核提出）。只有传输是假的，别的都是真的；成环的话通知数会一路涨，卡住的话
// 起插件、等起停做完的那几个 await 回不来，两种都会让这些测试失败
import { PLUGIN_API_LEVEL, PLUGIN_API_MIN_LEVEL } from '@openatelier/sdk';
import { describe, expect, test, vi } from 'vitest';
import { createTestHosts, TEST_ENDPOINT, TEST_HOST_ID, type TestHosts } from '../hosts/testing.ts';
import { createClientRoot, startWorkbench } from '../runtime/workbench-runtime.ts';
import { createMemoryPage } from '../storage/memory-platform.ts';
import { TEST_APP } from './app-info.ts';
import { PluginRoster } from './plugin-roster.ts';
import { testHostReport, testSourceOf } from './testing.ts';

const BOARD = 'alice.board';
const TOPIC = 'plugins.installed';
const EPOCH = 'boot-1';
const API = { level: PLUGIN_API_LEVEL, min: PLUGIN_API_MIN_LEVEL };
const RECONNECT_DELAY_MS = 1500;
// 一次插件表变化引起的通知，正常是个位数；成环的话每一圈都会再通知一次，没有上限
const MAX_NOTIFICATIONS = 30;

type Order = 'hosts-first' | 'hosts-last';
const ORDERS: readonly Order[] = ['hosts-first', 'hosts-last'];

// 按入口的写法起：到 host 的连接放在根上，再起工作台；要么反过来，工作台先起、连接后到。计数的监听在两个服务一出来
// 就订上、在装插件和握手之前：成环的话从接线那一刻就开始，等到接好线再订就晚了（同步递归走到那儿以前就爆栈了，
// 错被日志吞掉，计数一次都没起作用）
async function startWired(order: Order) {
  const root = createClientRoot();
  const pluginNotices = vi.fn<() => void>();
  const hostNotices = vi.fn<() => void>();
  const connect = (): TestHosts => {
    const kit = createTestHosts({ root, endpoint: { ...TEST_ENDPOINT, isLocal: true } });
    kit.hosts.subscribe(hostNotices);
    return kit;
  };
  const early = order === 'hosts-first' ? connect() : undefined;
  const runtime = await startWorkbench({
    roster: new PluginRoster(),
    root,
    firstCanvas: { name: '画布 1', icon: 'square' },
    unreadableCanvas: { name: '读不出来的画布', icon: 'triangle-alert' },
    platform: createMemoryPage().platform,
    app: TEST_APP,
  });
  runtime.installedPlugins.subscribe(pluginNotices);
  const kit = early ?? connect();
  const applied = vi.fn<() => void>();
  await runtime.installedPlugins.install([testSourceOf({ id: BOARD, inject: [], apply: applied })]);
  return { ...kit, root, runtime, applied, pluginNotices, hostNotices };
}

type Wired = Awaited<ReturnType<typeof startWired>>;

// host 握手带上插件表，再给 plugins.installed 开场
function handshake(wired: Wired, state: string): void {
  const plugins = [testHostReport(BOARD, state)];
  wired.peer.accept({ plugins, pluginApi: API, safeMode: false });
  wired.peer.open(TOPIC, { data: { plugins }, epoch: EPOCH, seq: 0 });
}

// 成环抛的错（爆栈）会被日志接住、不会让测试直接挂：根上的日志里不能有 error，通知数不能越滚越多
function expectSettled(wired: Wired, limit: number): void {
  const errors = wired.root.logger.buffer.filter((message) => message.type === 'error');
  expect(errors).toEqual([]);
  expect(wired.pluginNotices.mock.calls.length).toBeLessThan(limit);
  expect(wired.hostNotices.mock.calls.length).toBeLessThan(limit);
}

describe.each(ORDERS)('ctx.hosts 和 ctx.installedPlugins 接在一起：%s', (order) => {
  test('host 还没连上就读 list()：页面装的插件照常起来，没有 host 的报告，不卡', async () => {
    const wired = await startWired(order);
    expect(wired.hosts.local()).toMatchObject({ state: 'connecting', plugins: null });
    expect(wired.runtime.installedPlugins.list()).toMatchObject([
      { id: BOARD, state: 'running', clientState: 'running', host: null },
    ]);
    expect(wired.applied).toHaveBeenCalledOnce();
    await wired.runtime.installedPlugins.whenReconciled();
    expectSettled(wired, MAX_NOTIFICATIONS);
  });

  test('host 连上以后插件表变化：列表和前端半跟着变，通知没有越滚越多', async () => {
    const wired = await startWired(order);
    handshake(wired, 'running');
    await wired.runtime.installedPlugins.whenReconciled();
    expect(wired.runtime.installedPlugins.list()[0]).toMatchObject({
      state: 'running',
      host: { id: BOARD, state: 'running' },
    });
    const baseline = wired.applied.mock.calls.length;

    wired.peer.event(TOPIC, {
      data: { changed: [testHostReport(BOARD, 'disabled')], removed: [] },
      epoch: EPOCH,
      prevSeq: 0,
      seq: 1,
    });
    await wired.runtime.installedPlugins.whenReconciled();
    expect(wired.runtime.installedPlugins.list()[0]).toMatchObject({
      state: 'disabled',
      clientState: 'disabled',
    });
    wired.peer.event(TOPIC, {
      data: { changed: [testHostReport(BOARD, 'running')], removed: [] },
      epoch: EPOCH,
      prevSeq: 1,
      seq: 2,
    });
    await wired.runtime.installedPlugins.whenReconciled();
    expect(wired.runtime.installedPlugins.list()[0]?.state).toBe('running');
    expect(wired.applied.mock.calls.length).toBe(baseline + 1);
    expectSettled(wired, MAX_NOTIFICATIONS);
  });

  test('host 断线再重连：断线时保留最后的报告，重连按新的握手换整张表', async () => {
    const wired = await startWired(order);
    handshake(wired, 'disabled');
    await wired.runtime.installedPlugins.whenReconciled();
    expect(wired.runtime.installedPlugins.list()[0]).toMatchObject({ state: 'disabled' });

    wired.peer.socket().drop();
    expect(wired.hosts.get(TEST_HOST_ID)?.state).toBe('offline');
    expect(wired.runtime.installedPlugins.list()[0]).toMatchObject({
      state: 'disabled',
      host: { state: 'disabled' },
    });

    wired.scheduler.advance(RECONNECT_DELAY_MS);
    handshake(wired, 'running');
    await wired.runtime.installedPlugins.whenReconciled();
    expect(wired.hosts.get(TEST_HOST_ID)?.state).toBe('online');
    expect(wired.runtime.installedPlugins.list()[0]).toMatchObject({
      state: 'running',
      clientState: 'running',
    });
    expectSettled(wired, MAX_NOTIFICATIONS * 2);
  });
});
