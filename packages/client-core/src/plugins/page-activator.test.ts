// 真的 ctx.hosts（HostsService）、真的 PageActivator、PageLoader、插件表接在同一个根上，只有传输是假的（需求 0242、0250）：
// 注册表来了只登记、代码不跑；条件来了才按地址 import、apply，同一个插件只起一次；换代数、撤掉就停；起没起好经
// reportPageStart 报给 host，取不到的不报；有后台部分的先请 host 带起来；谁先建都一样
import {
  componentCondition,
  hostIdSchema,
  PLUGIN_PAGE_FILES,
  pluginsContract,
  wireName,
  type RegistryEntry,
  shellOverlaysRules,
  shellSettingsEntryRules,
  STARTUP_CONDITION,
  UI_STEPS,
  type UiGroup,
  type UiRole,
} from '@openatelier/protocol';
import {
  PLUGIN_API_LEVELS,
  pageContractOf,
  type Context,
  type PagePluginContext,
} from '@openatelier/sdk';
import { describe, expect, test, vi } from 'vitest';
import { createTestHosts, TEST_ENDPOINT, type TestHosts } from '../hosts/testing.ts';
import { createClientRoot } from '../runtime/workbench-runtime.ts';
import type { BuiltInPlugin } from './page-activator.ts';
import { startPagePlugins } from './page-plugins.ts';
import { PluginTable } from './plugin-table.ts';
import { createPluginTestApis, type PluginTestApis } from './plugin-test-apis.ts';
import {
  memoryPrefs,
  provideTestPageKernel,
  recordingStyles,
  recordingUiGroup,
  TEST_PAGE_ORIGIN,
  testPageFileUrl,
  testRegistryEntryOf,
} from './testing.ts';

const REGISTRY_TOPIC = wireName(pluginsContract, 'registry');
const REPORT_METHOD = wireName(pluginsContract, 'reportPageStart');
const ACTIVATE_METHOD = wireName(pluginsContract, 'activate');
const FIRST_FRAME_METHOD = wireName(pluginsContract, 'reportFirstFrame');
const EPOCH = 'boot-1';
const API = PLUGIN_API_LEVELS;
const RECONNECT_DELAY_MS = 1500;
const START_TIMEOUT_MS = 10_000;
const COMPONENT = 'alice.board/card';
const MICROTASK_TICKS = 10;

type Order = 'hosts-first' | 'activator-first';
const ORDERS: readonly Order[] = ['hosts-first', 'activator-first'];

function startWired(
  order: Order = 'hosts-first',
  builtIn: readonly BuiltInPlugin[] = [],
  testing?: PluginTestApis,
) {
  const root = createClientRoot();
  const modules = new Map<string, unknown>();
  const unreachable = new Set<string>();
  const imported = vi.fn<(url: string) => void>();
  const timers = new Map<number, () => void>();
  const recorder = recordingUiGroup();
  const styles = recordingStyles();
  const importModule = (url: string): Promise<unknown> => {
    imported(url);
    return modules.has(url)
      ? Promise.resolve(modules.get(url))
      : Promise.reject(new Error(`求值出错 ${url}`));
  };
  const connect = (): TestHosts =>
    createTestHosts({ root, endpoint: { ...TEST_ENDPOINT, isLocal: true } });
  const early = order === 'hosts-first' ? connect() : undefined;
  const pluginTable = new PluginTable();
  const kernel = provideTestPageKernel(root, pluginTable);
  const { activator, uiRoles } = startPagePlugins(root, {
    pluginTable,
    importModule,
    isReachable: (url) => Promise.resolve(!unreachable.has(url)),
    loadStyle: styles.loadStyle,
    afterDelay: (delayMs, callback) => {
      timers.set(delayMs, callback);
      return () => timers.delete(delayMs);
    },
    origin: TEST_PAGE_ORIGIN,
    builtIn,
    isUserGesture: () => false,
    uiGroup: recorder.parts,
    prefsOf: memoryPrefs(),
    ...(testing === undefined ? {} : { testing }),
  });
  const kit = early ?? connect();
  let seq = 0;
  const handshake = (entries: readonly RegistryEntry[], uiGroup?: UiGroup): void => {
    kit.peer.accept({
      plugins: [...entries],
      pluginApi: API,
      safeMode: false,
      ...(uiGroup === undefined ? {} : { uiGroup }),
    });
    kit.peer.open(REGISTRY_TOPIC, { data: entries, epoch: EPOCH, seq: 0 });
    seq = 0;
  };
  const push = (changed: readonly RegistryEntry[], removed: readonly string[] = []): void => {
    kit.peer.event(REGISTRY_TOPIC, {
      data: { changed, removed },
      epoch: EPOCH,
      prevSeq: seq,
      seq: seq + 1,
    });
    seq += 1;
  };
  const requestsOf = (method: string) =>
    kit.peer
      .requests()
      .filter((frame) => frame.method === method)
      .map((frame) => frame.input);
  const fire = (delayMs: number): void => timers.get(delayMs)?.();
  return {
    ...kit,
    root,
    kernel,
    pluginTable,
    activator,
    modules,
    unreachable,
    imported,
    styles,
    uiRoles,
    handshake,
    push,
    fire,
    uiGroupEvents: recorder.events,
    page: recorder.page,
    reports: () => requestsOf(REPORT_METHOD),
    firstFrames: () => requestsOf(FIRST_FRAME_METHOD),
    activations: () => requestsOf(ACTIVATE_METHOD),
  };
}

function pluginOf(apply: (ctx: Context) => unknown, id = 'alice.board') {
  const entry = testRegistryEntryOf({ id, inject: [], components: [`${id}/card`], apply });
  return { entry, module: { apply }, condition: componentCondition(`${id}/card`) };
}

// 起一个前端部分这会儿取不到的插件、触发它一次：取不到只在这个窗口算
async function triggerUnreachable() {
  const wired = startWired();
  const apply = vi.fn<(ctx: Context) => void>();
  const { entry, module, condition } = pluginOf(apply);
  const url = testPageFileUrl(entry);
  wired.modules.set(url, module);
  wired.unreachable.add(url);
  wired.handshake([entry]);
  await wired.activator.whenSettled();
  await wired.activator.trigger(condition);
  return { wired, apply, entry, url, condition };
}

// 第 1 代的 import 卡在路上、第 2 代（有哪几部分由调用方定）的前端部分已经备好：换代作废的用例共用
async function startOldGenerationImport(nextParts: RegistryEntry['page']['parts']) {
  const wired = startWired();
  const oldApply = vi.fn<(ctx: Context) => void>();
  const newApply = vi.fn<(ctx: Context) => void>();
  const { entry, condition } = pluginOf(oldApply);
  const next: RegistryEntry = {
    ...entry,
    generation: 2,
    page: { ...entry.page, parts: nextParts },
  };
  const oldImport = Promise.withResolvers<unknown>();
  wired.modules.set(testPageFileUrl(entry), oldImport.promise);
  wired.modules.set(testPageFileUrl(next), { apply: newApply });
  wired.handshake([entry]);
  await wired.activator.whenSettled();
  const oldTrigger = wired.activator.trigger(condition);
  await vi.waitFor(() => expect(wired.imported).toHaveBeenCalledOnce());
  return { wired, entry, condition, next, oldApply, newApply, oldImport, oldTrigger };
}

function expectNoErrors(wired: ReturnType<typeof startWired>): void {
  const errors = wired.root.logger.buffer.filter((message) => message.type === 'error');
  expect(errors).toEqual([]);
}

describe.each(ORDERS)('跟着本机 host 的注册表：%s', (order) => {
  test('注册表来了只登记：组件知道归谁、代码没跑；条件来了才按同源地址 import、apply 一次，报「起好了」', async () => {
    const wired = startWired(order);
    const apply = vi.fn<(ctx: Context) => void>();
    const { entry, module, condition } = pluginOf(apply);
    wired.modules.set(testPageFileUrl(entry), module);
    wired.handshake([entry]);
    await wired.activator.whenSettled();
    expect(wired.pluginTable.declaredOwnerOf(COMPONENT)).toBe('alice.board');
    expect(wired.imported).not.toHaveBeenCalled();
    await Promise.all([wired.activator.trigger(condition), wired.activator.trigger(condition)]);
    await wired.activator.trigger(condition);
    expect(wired.imported).toHaveBeenCalledOnce();
    expect(wired.imported).toHaveBeenCalledWith(testPageFileUrl(entry));
    expect(apply).toHaveBeenCalledOnce();
    expect(wired.reports()).toEqual([
      expect.objectContaining({ id: entry.id, generation: 1, outcome: 'started' }),
    ]);
    expectNoErrors(wired);
  });

  test('换了代数：停旧的，下次触发按新地址起新的；撤掉就停、撤掉登记', async () => {
    const wired = startWired(order);
    const dispose = vi.fn<() => void>();
    const apply = vi.fn<(ctx: Context) => void>((ctx) => {
      ctx.effect(() => dispose);
    });
    const { entry, module, condition } = pluginOf(apply);
    const next = { ...entry, generation: 2 };
    wired.modules.set(testPageFileUrl(entry), module);
    wired.modules.set(testPageFileUrl(next), module);
    wired.handshake([entry]);
    await wired.activator.whenSettled();
    await wired.activator.trigger(condition);
    wired.push([next]);
    await wired.activator.whenSettled();
    expect(dispose).toHaveBeenCalledOnce();
    await wired.activator.trigger(condition);
    expect(wired.imported).toHaveBeenLastCalledWith(testPageFileUrl(next));
    expect(apply).toHaveBeenCalledTimes(2);
    wired.push([], [entry.id]);
    await wired.activator.whenSettled();
    expect(dispose).toHaveBeenCalledTimes(2);
    expect(wired.pluginTable.declaredOwnerOf(COMPONENT)).toBeUndefined();
    expectNoErrors(wired);
  });

  test('host 断线：起着的插件不动；重连按新握手的注册表', async () => {
    const wired = startWired(order);
    const apply = vi.fn<(ctx: Context) => void>();
    const { entry, module, condition } = pluginOf(apply);
    wired.modules.set(testPageFileUrl(entry), module);
    wired.handshake([entry]);
    await wired.activator.whenSettled();
    await wired.activator.trigger(condition);
    wired.peer.socket().drop();
    await wired.activator.whenSettled();
    wired.scheduler.advance(RECONNECT_DELAY_MS);
    wired.handshake([entry]);
    await wired.activator.whenSettled();
    await wired.activator.trigger(condition);
    expect(apply).toHaveBeenCalledOnce();
    expectNoErrors(wired);
  });
});

describe('触发（需求 0250）', () => {
  test('外壳经插件表要一个声明了的组件：触发它；没人声明的组件不触发', async () => {
    const wired = startWired();
    const apply = vi.fn<(ctx: Context) => void>();
    const { entry, module } = pluginOf(apply);
    wired.modules.set(testPageFileUrl(entry), module);
    wired.handshake([entry]);
    await wired.activator.whenSettled();
    expect(wired.pluginTable.requestComponent('bob.other/card', null)).toBe(false);
    expect(wired.pluginTable.requestComponent(COMPONENT, null)).toBe(true);
    await vi.waitFor(() => expect(apply).toHaveBeenCalledOnce());
  });

  test('页签要组件只请页签对着的那台主机带起后台部分；没记主机的一台不请、只起前端部分（需求 0255）', async () => {
    const wired = startWired();
    const apply = vi.fn<(ctx: Context) => void>();
    const { entry, module } = pluginOf(apply);
    const withHost: RegistryEntry = { ...entry, page: { ...entry.page, parts: ['page', 'host'] } };
    wired.modules.set(testPageFileUrl(withHost), module);
    wired.handshake([withHost]);
    await wired.activator.whenSettled();
    const hostId = wired.pluginTable.entryOf(entry.id)?.hostId ?? null;
    expect(hostId).not.toBeNull();
    wired.pluginTable.requestComponent(COMPONENT, null);
    await wired.activator.whenSettled();
    expect(apply).toHaveBeenCalledOnce();
    expect(wired.activations()).toEqual([]);
    // 前端部分起过了，后来对着这台主机的页签照样请它带起后台部分，前端部分不再起
    wired.pluginTable.requestComponent(COMPONENT, hostId);
    await vi.waitFor(() => expect(wired.activations()).toEqual([{ id: entry.id }]));
    wired.peer.reply(ACTIVATE_METHOD, { output: {} });
    // 请过的不再请（回了的请求从待回里拿掉了）
    await vi.waitFor(() => expect(wired.activations()).toEqual([]));
    wired.pluginTable.requestComponent(COMPONENT, hostId);
    await wired.activator.whenSettled();
    expect(wired.activations()).toEqual([]);
    expect(apply).toHaveBeenCalledOnce();
  });

  test('页签对着的主机没列着它的后台部分：不请，只起前端部分（需求 0255）', async () => {
    const wired = startWired();
    const apply = vi.fn<(ctx: Context) => void>();
    const { entry, module } = pluginOf(apply);
    const withHost: RegistryEntry = { ...entry, page: { ...entry.page, parts: ['page', 'host'] } };
    wired.modules.set(testPageFileUrl(withHost), module);
    wired.handshake([withHost]);
    await wired.activator.whenSettled();
    wired.pluginTable.requestComponent(COMPONENT, hostIdSchema.parse('another-host'));
    await wired.activator.whenSettled();
    expect(apply).toHaveBeenCalledOnce();
    expect(wired.activations()).toEqual([]);
  });

  test('每一步记进插件表：正在起 → 起好了；起不来带诊断；取不到（需求 0255）', async () => {
    const wired = startWired();
    const started = pluginOf(() => undefined, 'alice.fine');
    const failing = pluginOf(() => {
      throw new Error('起不来');
    }, 'alice.broken');
    const away = pluginOf(() => undefined, 'alice.away');
    for (const each of [started, failing, away]) {
      wired.modules.set(testPageFileUrl(each.entry), each.module);
    }
    wired.unreachable.add(testPageFileUrl(away.entry));
    wired.handshake([started.entry, failing.entry, away.entry]);
    await wired.activator.whenSettled();
    expect(wired.pluginTable.pageStatusOf(started.entry.id)).toBeUndefined();
    const triggered = wired.activator.trigger(started.condition);
    expect(wired.pluginTable.pageStatusOf(started.entry.id)).toEqual({ phase: 'starting' });
    await triggered;
    await wired.activator.trigger(failing.condition);
    await wired.activator.trigger(away.condition);
    expect(wired.pluginTable.pageStatusOf(started.entry.id)).toEqual({ phase: 'started' });
    expect(wired.pluginTable.pageStatusOf(failing.entry.id)).toEqual({
      phase: 'failed',
      diagnostic: { code: 'apply-failed', params: { message: '起不来' } },
    });
    expect(wired.pluginTable.pageStatusOf(away.entry.id)).toEqual({ phase: 'unreachable' });
    // 注册表撤掉、换了代：作废，新一代要再触发
    wired.push([], [failing.entry.id]);
    await wired.activator.whenSettled();
    expect(wired.pluginTable.pageStatusOf(failing.entry.id)).toBeUndefined();
  });

  test('取不到的：本机 host 断了再连上，自己再取一次（需求 0255）', async () => {
    const { wired, apply, entry, url } = await triggerUnreachable();
    expect(wired.pluginTable.pageStatusOf(entry.id)).toEqual({ phase: 'unreachable' });
    wired.unreachable.delete(url);
    wired.peer.socket().drop();
    await wired.activator.whenSettled();
    expect(apply).not.toHaveBeenCalled();
    wired.scheduler.advance(RECONNECT_DELAY_MS);
    wired.handshake([entry]);
    await vi.waitFor(() => expect(apply).toHaveBeenCalledOnce());
    await wired.activator.whenSettled();
    expect(wired.pluginTable.pageStatusOf(entry.id)).toEqual({ phase: 'started' });
  });

  test('有后台部分的：先请 host 带起来，host 回了才起前端部分', async () => {
    const wired = startWired();
    const apply = vi.fn<(ctx: Context) => void>();
    const { entry, module, condition } = pluginOf(apply);
    const withHost: RegistryEntry = { ...entry, page: { ...entry.page, parts: ['page', 'host'] } };
    wired.modules.set(testPageFileUrl(withHost), module);
    wired.handshake([withHost]);
    await wired.activator.whenSettled();
    const triggered = wired.activator.trigger(condition);
    // 门面按 hostId 找连接、线上不再带它
    await vi.waitFor(() => expect(wired.activations()).toEqual([{ id: entry.id }]));
    expect(apply).not.toHaveBeenCalled();
    wired.peer.reply(ACTIVATE_METHOD, { output: {} });
    await triggered;
    expect(apply).toHaveBeenCalledOnce();
  });

  test('断线的 host 不问：它还留着上次的注册表，问它要排队等到连上；前端部分照样起', async () => {
    const wired = startWired();
    const apply = vi.fn<(ctx: Context) => void>();
    const { entry, module, condition } = pluginOf(apply);
    const withHost: RegistryEntry = { ...entry, page: { ...entry.page, parts: ['page', 'host'] } };
    wired.modules.set(testPageFileUrl(withHost), module);
    wired.handshake([withHost]);
    await wired.activator.whenSettled();
    wired.peer.socket().drop();
    await wired.activator.whenSettled();
    await wired.activator.trigger(condition);
    expect(apply).toHaveBeenCalledOnce();
    expect(wired.activations()).toEqual([]);
  });

  test('测试构建编进页面的前端部分、后台部分在 host 的注册表里：照样请 host 带起来', async () => {
    const apply = vi.fn<(ctx: Context) => void>();
    const { entry, condition } = pluginOf(apply);
    const wired = startWired('hosts-first', [{ entry, load: () => Promise.resolve({ apply }) }]);
    const hostOnly: RegistryEntry = {
      ...entry,
      page: { ...entry.page, parts: ['host', 'shared'] },
    };
    wired.handshake([hostOnly]);
    await wired.activator.whenSettled();
    const triggered = wired.activator.trigger(condition);
    await vi.waitFor(() => expect(wired.activations()).toEqual([{ id: entry.id }]));
    wired.peer.reply(ACTIVATE_METHOD, { output: {} });
    await triggered;
    expect(apply).toHaveBeenCalledOnce();
  });

  test('取不到：只在这个窗口算，不报 host；下次触发（重连后）再取', async () => {
    const { wired, apply, url, condition } = await triggerUnreachable();
    expect(wired.imported).not.toHaveBeenCalled();
    expect(wired.reports()).toEqual([]);
    wired.unreachable.delete(url);
    await wired.activator.trigger(condition);
    expect(apply).toHaveBeenCalledOnce();
  });
});

describe('起不来的报给 host（需求 0242、0250）', () => {
  test('求值出错、入口形状不对：报 load-failed，别的插件照起', async () => {
    const wired = startWired();
    const broken = pluginOf(() => undefined, 'alice.broken');
    const shapeless = pluginOf(() => undefined, 'alice.shapeless');
    const apply = vi.fn<(ctx: Context) => void>();
    const fine = pluginOf(apply, 'alice.fine');
    wired.modules.set(testPageFileUrl(shapeless.entry), { inject: [] });
    wired.modules.set(testPageFileUrl(fine.entry), fine.module);
    wired.handshake([broken.entry, shapeless.entry, fine.entry]);
    await wired.activator.whenSettled();
    for (const each of [broken, shapeless, fine]) {
      await wired.activator.trigger(each.condition);
    }
    expect(apply).toHaveBeenCalledOnce();
    expect(wired.reports()).toEqual([
      expect.objectContaining({
        id: 'alice.broken',
        outcome: { failed: expect.objectContaining({ code: 'load-failed' }) },
      }),
      expect.objectContaining({
        id: 'alice.shapeless',
        outcome: { failed: expect.objectContaining({ code: 'load-failed' }) },
      }),
      expect.objectContaining({ id: 'alice.fine', outcome: 'started' }),
    ]);
  });

  test('包里有样式（需求 0269）：import 之前载好同一版那份 page.css，apply 时已经在了；停了撤掉；没有样式的不载', async () => {
    const wired = startWired();
    let stylesAtApply: readonly string[] = [];
    const styled = pluginOf(() => {
      stylesAtApply = wired.styles.loaded();
    }, 'alice.styled');
    const entry: RegistryEntry = {
      ...styled.entry,
      page: { ...styled.entry.page, parts: ['page', 'style'] },
    };
    const plain = pluginOf(() => undefined, 'alice.plain');
    const styleUrl = testPageFileUrl(entry, PLUGIN_PAGE_FILES.style);
    wired.modules.set(testPageFileUrl(entry), styled.module);
    wired.modules.set(testPageFileUrl(plain.entry), plain.module);
    wired.handshake([entry, plain.entry]);
    await wired.activator.whenSettled();
    await wired.activator.trigger(styled.condition);
    await wired.activator.trigger(plain.condition);
    expect(stylesAtApply).toEqual([styleUrl]);
    expect(wired.styles.loaded()).toEqual([styleUrl]);
    wired.push([], [entry.id]);
    await wired.activator.whenSettled();
    expect(wired.styles.loaded()).toEqual([]);
    expectNoErrors(wired);
  });

  test('换代：换成新一代那份样式，旧的跟着旧一代撤（需求 0269）', async () => {
    const wired = startWired();
    const styled = pluginOf(() => undefined);
    const entry: RegistryEntry = {
      ...styled.entry,
      page: { ...styled.entry.page, parts: ['page', 'style'] },
    };
    const next: RegistryEntry = { ...entry, generation: 2 };
    wired.modules.set(testPageFileUrl(entry), styled.module);
    wired.modules.set(testPageFileUrl(next), styled.module);
    wired.handshake([entry]);
    await wired.activator.whenSettled();
    await wired.activator.trigger(styled.condition);
    wired.push([next]);
    await wired.activator.whenSettled();
    await wired.activator.trigger(styled.condition);
    expect(wired.styles.loaded()).toEqual([testPageFileUrl(next, PLUGIN_PAGE_FILES.style)]);
  });

  test('样式载不进（需求 0269）：当起不来报 load-failed，入口不 import、apply 不跑', async () => {
    const wired = startWired();
    const apply = vi.fn<(ctx: Context) => void>();
    const styled = pluginOf(apply);
    const entry: RegistryEntry = {
      ...styled.entry,
      page: { ...styled.entry.page, parts: ['page', 'style'] },
    };
    wired.modules.set(testPageFileUrl(entry), styled.module);
    wired.styles.failing.add(testPageFileUrl(entry, PLUGIN_PAGE_FILES.style));
    wired.handshake([entry]);
    await wired.activator.whenSettled();
    await wired.activator.trigger(styled.condition);
    expect(wired.imported).not.toHaveBeenCalled();
    expect(apply).not.toHaveBeenCalled();
    expect(wired.reports()).toEqual([
      expect.objectContaining({
        id: entry.id,
        outcome: { failed: expect.objectContaining({ code: 'load-failed' }) },
      }),
    ]);
  });

  test('入口 import 出错（需求 0269，一审 S1）：先载好的样式撤掉，报 load-failed', async () => {
    const wired = startWired();
    const styled = pluginOf(() => undefined);
    const entry: RegistryEntry = {
      ...styled.entry,
      page: { ...styled.entry.page, parts: ['page', 'style'] },
    };
    // 入口模块不备：import 时求值出错
    wired.handshake([entry]);
    await wired.activator.whenSettled();
    await wired.activator.trigger(styled.condition);
    expect(wired.imported).toHaveBeenCalledWith(testPageFileUrl(entry));
    expect(wired.styles.loaded()).toEqual([]);
    expect(wired.reports()).toEqual([
      expect.objectContaining({
        id: entry.id,
        outcome: { failed: expect.objectContaining({ code: 'load-failed' }) },
      }),
    ]);
  });

  test('入口 import 回来时这一次已经作废（需求 0269，一审 S1）：先载好的样式撤掉，不留在页里', async () => {
    const wired = startWired();
    const apply = vi.fn<(ctx: Context) => void>();
    const styled = pluginOf(apply);
    const entry: RegistryEntry = {
      ...styled.entry,
      page: { ...styled.entry.page, parts: ['page', 'style'] },
    };
    const imported = Promise.withResolvers<unknown>();
    wired.modules.set(testPageFileUrl(entry), imported.promise);
    wired.handshake([entry]);
    await wired.activator.whenSettled();
    const triggered = wired.activator.trigger(styled.condition);
    await vi.waitFor(() => expect(wired.imported).toHaveBeenCalledOnce());
    expect(wired.styles.loaded()).toEqual([testPageFileUrl(entry, PLUGIN_PAGE_FILES.style)]);
    wired.fire(START_TIMEOUT_MS);
    await triggered;
    imported.resolve(styled.module);
    await imported.promise;
    // 迟到的 import 回来以后那几步都在微任务里：让它们走完再看
    for (let tick = 0; tick < MICROTASK_TICKS; tick += 1) {
      await Promise.resolve();
    }
    expect(apply).not.toHaveBeenCalled();
    expect(wired.styles.loaded()).toEqual([]);
  });

  test('apply 抛错：报 apply-failed', async () => {
    const wired = startWired();
    const { entry, module, condition } = pluginOf(() => {
      throw new Error('起不来');
    });
    wired.modules.set(testPageFileUrl(entry), module);
    wired.handshake([entry]);
    await wired.activator.whenSettled();
    await wired.activator.trigger(condition);
    expect(wired.reports()).toEqual([
      expect.objectContaining({
        outcome: { failed: { code: 'apply-failed', params: { message: '起不来' } } },
      }),
    ]);
  });

  test('apply 10 秒没完：报 start-timeout、停掉这一代', async () => {
    const wired = startWired();
    const { entry, module, condition } = pluginOf(() => new Promise<never>(() => undefined));
    wired.modules.set(testPageFileUrl(entry), module);
    wired.handshake([entry]);
    await wired.activator.whenSettled();
    const triggered = wired.activator.trigger(condition);
    await vi.waitFor(() => expect(wired.imported).toHaveBeenCalledOnce());
    wired.fire(START_TIMEOUT_MS);
    await triggered;
    expect(wired.reports()).toEqual([
      expect.objectContaining({
        outcome: { failed: { code: 'start-timeout', params: { seconds: 10 } } },
      }),
    ]);
  });

  test('超时以后 import 才回来：作废，不建 fiber、不报 started（只报那一次 start-timeout）', async () => {
    const wired = startWired();
    const apply = vi.fn<(ctx: Context) => void>();
    const { entry, condition } = pluginOf(apply);
    const imported = Promise.withResolvers<unknown>();
    wired.modules.set(testPageFileUrl(entry), imported.promise);
    wired.handshake([entry]);
    await wired.activator.whenSettled();
    const triggered = wired.activator.trigger(condition);
    await vi.waitFor(() => expect(wired.imported).toHaveBeenCalledOnce());
    wired.fire(START_TIMEOUT_MS);
    await triggered;
    imported.resolve({ apply });
    await imported.promise;
    // 迟到的 import 回来以后那几步都在微任务里：让它们走完再看
    for (let tick = 0; tick < MICROTASK_TICKS; tick += 1) {
      await Promise.resolve();
    }
    expect(apply).not.toHaveBeenCalled();
    expect(wired.reports()).toEqual([
      expect.objectContaining({
        outcome: { failed: expect.objectContaining({ code: 'start-timeout' }) },
      }),
    ]);
  });

  test('换代时插件表一变就有人要新一代、新一代还在等主机：旧那一代在起的那一次马上作废，不先起来闪一下（需求 0255）', async () => {
    const { wired, entry, condition, next, oldApply, newApply, oldImport, oldTrigger } =
      await startOldGenerationImport(['page', 'host']);
    // 像页签那样：插件表一换成新一代（这时触发器还没清旧的那一次）就要它；每次插件表变了都要，触发器自己认得这一代已经在起
    const newTriggers: Promise<void>[] = [];
    wired.pluginTable.subscribe(() => {
      const isNewGeneration = wired.pluginTable.entryOf(entry.id)?.entry.generation === 2;
      if (isNewGeneration) {
        newTriggers.push(wired.activator.trigger(condition));
      }
    });
    wired.push([next]);
    await vi.waitFor(() => expect(wired.activations()).toEqual([{ id: entry.id }]));
    oldImport.resolve({ apply: oldApply });
    await oldTrigger;
    expect(oldApply).not.toHaveBeenCalled();
    wired.peer.reply(ACTIVATE_METHOD, { output: {} });
    await Promise.all(newTriggers);
    expect(newApply).toHaveBeenCalledOnce();
    expect(oldApply).not.toHaveBeenCalled();
  });

  test('import 进行中注册表换了代：旧的那一次作废不起，新一代起得来、不报 failed', async () => {
    const { wired, condition, next, oldApply, newApply, oldImport, oldTrigger } =
      await startOldGenerationImport(['page']);
    wired.push([next]);
    await wired.activator.whenSettled();
    await wired.activator.trigger(condition);
    expect(newApply).toHaveBeenCalledOnce();
    oldImport.resolve({ apply: oldApply });
    await oldTrigger;
    expect(oldApply).not.toHaveBeenCalled();
    expect(wired.reports()).toEqual([
      expect.objectContaining({ generation: 2, outcome: 'started' }),
    ]);
  });

  test('别的主机注册表里的插件：不拼地址、不取前端部分（设计第 10.5 节，需求 0262）', async () => {
    const wired = startWired();
    const apply = vi.fn<(ctx: Context) => void>();
    const { entry, module, condition } = pluginOf(apply);
    wired.modules.set(testPageFileUrl(entry), module);
    wired.handshake([]);
    await wired.activator.whenSettled();
    wired.pluginTable.apply([{ hostId: hostIdSchema.parse('another-host'), entry }]);
    await wired.activator.trigger(condition);
    expect(wired.imported).not.toHaveBeenCalled();
    expect(apply).not.toHaveBeenCalled();
  });

  test('地址里的 id、版本带中文、空格、+ 都各自编码', () => {
    const entry = { ...pluginOf(() => undefined).entry, version: '1.0.0-测试 版+3' };
    expect(testPageFileUrl(entry)).toBe(
      `${TEST_PAGE_ORIGIN}/plugins/alice.board/1.0.0-${encodeURIComponent('测试 版+3')}/~1/page.js`,
    );
  });
});

// 两个个人插件 alice.board、alice.notes 都起好，记下各自拿到的 ctx
async function startTwoPlugins(testing?: PluginTestApis) {
  const wired = startWired('hosts-first', [], testing);
  const contexts = new Map<string, Context>();
  const remember = (id: string) => (ctx: Context) => {
    contexts.set(id, ctx);
  };
  const board = pluginOf(remember('alice.board'));
  const notes = pluginOf(remember('alice.notes'), 'alice.notes');
  for (const plugin of [board, notes]) {
    wired.modules.set(testPageFileUrl(plugin.entry), plugin.module);
  }
  wired.handshake([board.entry, notes.entry]);
  await wired.activator.whenSettled();
  await wired.activator.trigger(board.condition);
  await wired.activator.trigger(notes.condition);
  return { wired, contexts, board };
}

describe('前端部分的 ctx（需求 0248 A3）', () => {
  test('self 是它自己的；读 self.dataDir、ctx.secrets 的 put、list 都抛中文，await、JSON.stringify 不抛；两个插件各起各的', async () => {
    const { wired, contexts } = await startTwoPlugins();
    for (const [id, ctx] of contexts) {
      expect(ctx.self.id).toBe(id);
      expect(() => ctx.self.dataDir).toThrow('前端部分没有私有目录');
      expect(() => ctx.secrets.put('token', '明文')).toThrow('前端部分没有 ctx.secrets');
      expect(() => ctx.secrets.list()).toThrow('前端部分没有 ctx.secrets');
      // 顺手碰一下的不抛：await、JSON.stringify
      await expect(Promise.resolve(ctx.secrets)).resolves.toBeDefined();
      expect(JSON.stringify({ secrets: ctx.secrets })).toBe('{"secrets":{}}');
    }
    expect([...contexts.keys()]).toEqual(['alice.board', 'alice.notes']);
    expectNoErrors(wired);
  });

  test('ctx.prefs（需求 0281）：每个插件一份、互不相见；记下的插件重起以后在 initial 里读得到', async () => {
    const { wired, contexts, board } = await startTwoPlugins();
    contexts.get('alice.board')?.prefs.set('minimap', true);
    expect(contexts.get('alice.board')?.prefs.initial).toEqual({});
    expect(contexts.get('alice.notes')?.prefs.initial).toEqual({});
    // 停掉再起一次：拿到的是那一刻记着的
    wired.push([], [board.entry.id]);
    await wired.activator.whenSettled();
    wired.push([board.entry]);
    await wired.activator.whenSettled();
    await wired.activator.trigger(board.condition);
    expect(contexts.get('alice.board')?.prefs.initial).toEqual({ minimap: true });
    expectNoErrors(wired);
  });

  test('ctx.testing（需求 0284）：交的接口按插件 id 记着；撤了、插件停了就没了；同一个插件交两次抛', async () => {
    const apis = createPluginTestApis();
    const { wired, contexts, board } = await startTwoPlugins(apis);
    const boardTesting = contexts.get('alice.board')?.testing;
    const withdraw = boardTesting?.expose({ name: '看板' });
    contexts.get('alice.notes')?.testing?.expose({ name: '笔记' });
    expect(apis.current()).toEqual({
      'alice.board': { name: '看板' },
      'alice.notes': { name: '笔记' },
    });
    expect(() => boardTesting?.expose({ name: '又一份' })).toThrow('已经交着测试接口了');
    withdraw?.();
    expect(Object.keys(apis.current())).toEqual(['alice.notes']);
    boardTesting?.expose({ name: '看板' });
    // 插件停了：它交的跟着撤
    wired.push([], [board.entry.id]);
    await wired.activator.whenSettled();
    expect(Object.keys(apis.current())).toEqual(['alice.notes']);
    expectNoErrors(wired);
  });

  test('ctx.testing（需求 0284）：加载器没给测试接口表（正式构建）时是 undefined，读它不抛', async () => {
    const { wired, contexts } = await startTwoPlugins();
    for (const ctx of contexts.values()) {
      expect(ctx.testing).toBeUndefined();
    }
    expectNoErrors(wired);
  });
});

// 界面系统插件（需求 0265）：系统插件页面一起来就起；ctx.layers、页面侧 provide 只给系统插件；版本组按角色定要不要整页重载
const CANVAS_PLUGIN = 'openatelier.test-canvas';
const SETTINGS_PLUGIN = 'openatelier.test-settings';
const CANVASES_SERVICE = `${CANVAS_PLUGIN}/canvases`;
const READ_RULE = { risk: 'read' } as const;

/** 一个系统插件：给了 `services` 就在清单里声明它们（页面侧），给了 `requires` 就声明要用。 */
function systemPluginOf(
  id: string,
  apply: (ctx: Context) => unknown,
  manifest: {
    readonly services?: RegistryEntry['page']['registrations']['services'];
    readonly requires?: RegistryEntry['page']['requires'];
  } = {},
) {
  const base = testRegistryEntryOf({ id, kind: 'system', inject: [], apply });
  const entry: RegistryEntry = {
    ...base,
    origin: 'bundled',
    page: {
      ...base.page,
      registrations: { ...base.page.registrations, services: [...(manifest.services ?? [])] },
      ...(manifest.requires === undefined ? {} : { requires: manifest.requires }),
    },
  };
  return { entry, module: { apply } };
}

function groupOf(members: readonly { entry: RegistryEntry; role: UiRole }[]): UiGroup {
  return {
    groupId: 'group-1',
    plugins: members.map(({ entry, role }) => ({
      id: entry.id,
      version: entry.version,
      generation: entry.generation,
      role,
      step: UI_STEPS.current,
    })),
    requiredRoles: members.map(({ role }) => role),
    reloadsLeft: 2,
  };
}

// 两个界面系统插件（画布、设置）放进注册表和版本组，握手；它们页面一起来就起
async function startUiGroup(
  canvasApply: (ctx: Context) => unknown,
  settingsApply: (ctx: Context) => unknown,
) {
  const wired = startWired();
  const canvas = systemPluginOf(CANVAS_PLUGIN, canvasApply);
  const settings = systemPluginOf(SETTINGS_PLUGIN, settingsApply);
  for (const plugin of [canvas, settings]) {
    wired.modules.set(testPageFileUrl(plugin.entry), plugin.module);
  }
  const group = groupOf([
    { entry: canvas.entry, role: 'canvas' },
    { entry: settings.entry, role: 'settings' },
  ]);
  wired.handshake([canvas.entry, settings.entry], group);
  await wired.activator.whenSettled();
  return { wired, canvas, settings, group };
}

function failToStart(): never {
  throw new Error('起不来');
}

describe('界面系统插件（需求 0265）', () => {
  test('系统插件的前端部分页面一起来就起（startup），不等谁触发；个人插件照旧等条件', async () => {
    const wired = startWired();
    const systemApply = vi.fn<(ctx: Context) => void>();
    const personalApply = vi.fn<(ctx: Context) => void>();
    const system = systemPluginOf(CANVAS_PLUGIN, systemApply);
    const personal = pluginOf(personalApply);
    wired.modules.set(testPageFileUrl(system.entry), system.module);
    wired.modules.set(testPageFileUrl(personal.entry), personal.module);
    wired.handshake([system.entry, personal.entry]);
    await wired.activator.whenSettled();
    expect(systemApply).toHaveBeenCalledOnce();
    expect(personalApply).not.toHaveBeenCalled();
    expectNoErrors(wired);
  });

  test('ctx.layers：系统插件能挂、每层一个，第二个抛；个人插件调被拒；插件停了跟着撤；拿不到内核的提供方表、窗口层的登记表', async () => {
    const wired = startWired();
    const contexts = new Map<string, Context>();
    const canvas = systemPluginOf(CANVAS_PLUGIN, (ctx) => {
      ctx.layers.mount('canvas', () => null);
    });
    const other = systemPluginOf(SETTINGS_PLUGIN, (ctx) => {
      contexts.set('system', ctx);
    });
    const personal = pluginOf((ctx) => {
      contexts.set('personal', ctx);
    });
    for (const plugin of [canvas, other, personal]) {
      wired.modules.set(testPageFileUrl(plugin.entry), plugin.module);
    }
    wired.handshake([canvas.entry, other.entry, personal.entry]);
    await wired.activator.whenSettled();
    await wired.activator.trigger(personal.condition);
    const { windowLayers } = wired.kernel;
    expect(windowLayers.occupantOf('canvas')?.owner).toBe(CANVAS_PLUGIN);
    const systemCtx = contexts.get('system');
    const personalCtx = contexts.get('personal');
    expect(() => systemCtx?.layers.mount('canvas', () => null)).toThrow('这一层已经有人了');
    expect(() => personalCtx?.layers.mount('panel', () => null)).toThrow('只给系统插件');
    expect(() => personalCtx?.layers.reportFirstFrame()).toThrow('只给系统插件');
    expect(systemCtx?.get('shellServices')).toBeUndefined();
    expect(personalCtx?.get('windowLayers')).toBeUndefined();
    wired.push([], [CANVAS_PLUGIN]);
    await wired.activator.whenSettled();
    expect(windowLayers.occupantOf('canvas')).toBeUndefined();
  });

  test('页面侧 provide：系统插件提供自己清单里的页面侧服务，别的系统插件按名字用；个人插件、没声明的、内核的服务都拒', async () => {
    const wired = startWired();
    // ctx.services 是加载器给每个插件挂的，类型上 cordis 的 Context 没有它：照 page-services.test.ts 的做法取
    const services = new Map<string, PagePluginContext['services']>();
    const contract = pageContractOf<{ count(): number }>({
      name: CANVASES_SERVICE,
      version: '1.0',
      side: 'page',
      title: '画布',
      allow: ['system'],
      methods: { count: READ_RULE },
      topics: {},
    });
    const description = {
      name: CANVASES_SERVICE,
      version: '1.0',
      allow: ['system' as const],
      methods: { count: READ_RULE },
      topics: {},
    };
    const provider = systemPluginOf(
      CANVAS_PLUGIN,
      (ctx) => {
        const own: PagePluginContext['services'] = Reflect.get(ctx, 'services');
        own.provide(contract, { count: () => 3 });
        services.set('provider', own);
      },
      {
        services: [
          {
            name: CANVASES_SERVICE,
            version: '1.0',
            side: 'page',
            title: '画布',
            contract: description,
          },
        ],
      },
    );
    const user = systemPluginOf(
      SETTINGS_PLUGIN,
      (ctx) => {
        services.set('user', Reflect.get(ctx, 'services'));
      },
      { requires: { services: { [CANVASES_SERVICE]: '1.0' } } },
    );
    const personal = pluginOf((ctx) => {
      services.set('personal', Reflect.get(ctx, 'services'));
    });
    for (const plugin of [provider, user, personal]) {
      wired.modules.set(testPageFileUrl(plugin.entry), plugin.module);
    }
    wired.handshake([provider.entry, user.entry, personal.entry]);
    await wired.activator.whenSettled();
    await wired.activator.trigger(personal.condition);
    const canvases = services.get('user')?.use<{ count(): number }>(CANVASES_SERVICE);
    expect(canvases?.count()).toBe(3);
    expect(canvases?.status().state).toBe('online');
    const overlays = pageContractOf<{ closeMenu(): void }>(shellOverlaysRules);
    const undeclared = pageContractOf<{ count(): number }>({
      name: `${CANVAS_PLUGIN}/hidden`,
      version: '1.0',
      side: 'page',
      title: '藏着的',
      allow: ['system'],
      methods: { count: READ_RULE },
      topics: {},
    });
    expect(() => services.get('personal')?.provide(contract, { count: () => 1 })).toThrow(
      '只有系统插件能提供',
    );
    expect(() => services.get('provider')?.provide(undeclared, { count: () => 1 })).toThrow(
      '清单里声明的页面侧服务',
    );
    expect(() =>
      services.get('provider')?.provide(overlays, { closeMenu: () => undefined }),
    ).toThrow('只能提供自己担的角色的角色契约');
  });

  test('角色契约只给担那个角色的插件：担画布的提供设置入口被拒，担设置的能提供（一审 S3）', async () => {
    const services = new Map<string, PagePluginContext['services']>();
    const remember = (key: string) => (ctx: Context) => {
      services.set(key, Reflect.get(ctx, 'services'));
    };
    const { wired } = await startUiGroup(remember('canvas'), remember('settings'));
    const settingsEntry = pageContractOf<{ close(): void }>(shellSettingsEntryRules);
    const implementation = { close: () => undefined };
    expect(() => services.get('canvas')?.provide(settingsEntry, implementation)).toThrow(
      '只能提供自己担的角色的角色契约',
    );
    expect(() => services.get('settings')?.provide(settingsEntry, implementation)).not.toThrow();
    expect(wired.kernel.shellServices.kernelFacade(settingsEntry).status().state).toBe('online');
  });

  test('画布 apply 抛错、host 说换下了：提示一条「画布起不来，换回上一个版本」、整页重载', async () => {
    const { wired } = await startUiGroup(failToStart, () => undefined);
    await vi.waitFor(() => expect(wired.reports()).toHaveLength(2));
    wired.peer.reply(REPORT_METHOD, { output: { reload: true } });
    wired.peer.reply(REPORT_METHOD, { output: { reload: false } });
    await vi.waitFor(() => expect(wired.uiGroupEvents).toContain('reload'));
    expect(wired.uiGroupEvents).toEqual(['await first frame', 'notify canvas reloading', 'reload']);
  });

  test('host 说不用重载（没有可退的、重载用完了）：画布交给安全模式页，设置这次只缺它、带「恢复插件…」', async () => {
    const { wired } = await startUiGroup(failToStart, failToStart);
    await vi.waitFor(() => expect(wired.reports()).toHaveLength(2));
    wired.peer.reply(REPORT_METHOD, { output: { reload: false } });
    wired.peer.reply(REPORT_METHOD, { output: { reload: false } });
    await vi.waitFor(() => expect(wired.uiGroupEvents).toHaveLength(3));
    expect(wired.uiGroupEvents).toEqual(
      expect.arrayContaining(['canvas unavailable', 'notify settings missing']),
    );
    expect(wired.uiGroupEvents).not.toContain('reload');
  });

  test('设置 10 秒没起来：提示「设置没起来，正在重新载入界面」、整页重载', async () => {
    const wired = startWired();
    const settings = systemPluginOf(SETTINGS_PLUGIN, () => new Promise<void>(() => undefined));
    wired.modules.set(testPageFileUrl(settings.entry), settings.module);
    wired.handshake([settings.entry], groupOf([{ entry: settings.entry, role: 'settings' }]));
    await vi.waitFor(() => expect(wired.imported).toHaveBeenCalledOnce());
    await vi.waitFor(() => {
      wired.fire(START_TIMEOUT_MS);
      expect(wired.reports()).toHaveLength(1);
    });
    expect(wired.reports()).toEqual([
      expect.objectContaining({ id: SETTINGS_PLUGIN, outcome: { failed: expect.anything() } }),
    ]);
    wired.peer.reply(REPORT_METHOD, { output: { reload: true } });
    await vi.waitFor(() => expect(wired.uiGroupEvents).toContain('reload'));
    expect(wired.uiGroupEvents).toEqual(['notify settings timed-out', 'reload']);
  });

  test('角色在起（需求 0269）：组里的设置还没有结果就算在起、通知一次；起好了不算，没在组里的角色从来不算', async () => {
    const wired = startWired();
    const gate = Promise.withResolvers<void>();
    const settings = systemPluginOf(SETTINGS_PLUGIN, () => gate.promise);
    const changed = vi.fn<() => void>();
    wired.uiRoles.subscribe(changed);
    wired.modules.set(testPageFileUrl(settings.entry), settings.module);
    wired.handshake([settings.entry], groupOf([{ entry: settings.entry, role: 'settings' }]));
    await vi.waitFor(() => expect(wired.imported).toHaveBeenCalledOnce());
    expect(wired.uiRoles.isStarting('settings')).toBe(true);
    expect(wired.uiRoles.isStarting('canvas')).toBe(false);
    const changesBefore = changed.mock.calls.length;
    gate.resolve();
    await vi.waitFor(() => expect(wired.uiRoles.isStarting('settings')).toBe(false));
    expect(changed.mock.calls.length).toBeGreaterThan(changesBefore);
  });

  test('角色在起（需求 0269）：起不来也算有了结果，不再算在起', async () => {
    const wired = startWired();
    const settings = systemPluginOf(SETTINGS_PLUGIN, failToStart);
    wired.modules.set(testPageFileUrl(settings.entry), settings.module);
    wired.handshake([settings.entry], groupOf([{ entry: settings.entry, role: 'settings' }]));
    await vi.waitFor(() => expect(wired.reports()).toHaveLength(1));
    expect(wired.uiRoles.isStarting('settings')).toBe(false);
  });

  test('版本组里的设置换了代（需求 0269）：不在页里热换，旧的照跑、不起新的，提示有了新版本', async () => {
    const wired = startWired();
    const dispose = vi.fn<() => void>();
    const settings = systemPluginOf(SETTINGS_PLUGIN, (ctx) => {
      ctx.effect(() => dispose);
    });
    const next: RegistryEntry = { ...settings.entry, generation: settings.entry.generation + 1 };
    wired.modules.set(testPageFileUrl(settings.entry), settings.module);
    wired.modules.set(testPageFileUrl(next), settings.module);
    wired.handshake([settings.entry], groupOf([{ entry: settings.entry, role: 'settings' }]));
    await vi.waitFor(() => expect(wired.reports()).toHaveLength(1));
    wired.push([next]);
    await wired.activator.whenSettled();
    await wired.activator.trigger(STARTUP_CONDITION);
    expect(dispose).not.toHaveBeenCalled();
    expect(wired.imported).not.toHaveBeenCalledWith(testPageFileUrl(next));
    expect(wired.uiGroupEvents).toContain('notify settings updated');
  });

  test('迟到作废：超时报了起不来，它挂上的层跟着撤掉', async () => {
    const wired = startWired();
    const canvas = systemPluginOf(CANVAS_PLUGIN, (ctx) => {
      ctx.layers.mount('canvas', () => null);
      return new Promise<void>(() => undefined);
    });
    wired.modules.set(testPageFileUrl(canvas.entry), canvas.module);
    wired.handshake([canvas.entry], groupOf([{ entry: canvas.entry, role: 'canvas' }]));
    await vi.waitFor(() =>
      expect(wired.kernel.windowLayers.occupantOf('canvas')?.owner).toBe(CANVAS_PLUGIN),
    );
    wired.fire(START_TIMEOUT_MS);
    await vi.waitFor(() => expect(wired.kernel.windowLayers.occupantOf('canvas')).toBeUndefined());
  });

  test('第一帧：只认组里担画布的那一代、只报一次；设置报的不理', async () => {
    const { wired } = await startUiGroup(
      (ctx) => {
        ctx.layers.reportFirstFrame();
        ctx.layers.reportFirstFrame();
      },
      (ctx) => {
        ctx.layers.reportFirstFrame();
      },
    );
    expect(wired.firstFrames()).toEqual([
      expect.objectContaining({ groupId: 'group-1', id: CANVAS_PLUGIN, generation: 1 }),
    ]);
    expect(wired.uiGroupEvents.filter((event) => event === 'first frame')).toHaveLength(1);
  });

  test('窗口看不见（document.hidden）时画不出动画帧：画布起好了就直接报第一帧', async () => {
    const wired = startWired();
    wired.page.isHidden = true;
    const canvas = systemPluginOf(CANVAS_PLUGIN, () => undefined);
    wired.modules.set(testPageFileUrl(canvas.entry), canvas.module);
    wired.handshake([canvas.entry], groupOf([{ entry: canvas.entry, role: 'canvas' }]));
    await wired.activator.whenSettled();
    expect(wired.firstFrames()).toEqual([expect.objectContaining({ id: CANVAS_PLUGIN })]);
  });

  test('窗口看得见时画布起好了不替它报：等插件自己画出第一帧', async () => {
    const wired = startWired();
    const canvas = systemPluginOf(CANVAS_PLUGIN, () => undefined);
    wired.modules.set(testPageFileUrl(canvas.entry), canvas.module);
    wired.handshake([canvas.entry], groupOf([{ entry: canvas.entry, role: 'canvas' }]));
    await wired.activator.whenSettled();
    expect(wired.firstFrames()).toEqual([]);
    expect(wired.uiGroupEvents).toEqual(['await first frame']);
  });
});
