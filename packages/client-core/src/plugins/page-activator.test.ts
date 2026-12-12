// 真的 ctx.hosts（HostsService）、真的 PageActivator、PageLoader、插件表接在同一个根上，只有传输是假的（需求 0242、0250）：
// 注册表来了只登记、代码不跑；条件来了才按地址 import、apply，同一个插件只起一次；换代数、撤掉就停；起没起好经
// reportPageStart 报给 host，取不到的不报；有后台部分的先请 host 带起来；谁先建都一样
import {
  componentCondition,
  hostIdSchema,
  pluginsContract,
  wireName,
  type RegistryEntry,
} from '@openatelier/protocol';
import { PLUGIN_API_LEVELS, type Context } from '@openatelier/sdk';
import { describe, expect, test, vi } from 'vitest';
import { createTestHosts, TEST_ENDPOINT, type TestHosts } from '../hosts/testing.ts';
import { createClientRoot } from '../runtime/workbench-runtime.ts';
import type { BuiltInPlugin } from './page-activator.ts';
import { startPagePlugins } from './page-plugins.ts';
import { PluginTable } from './plugin-table.ts';
import {
  provideTestPageKernel,
  TEST_PAGE_ORIGIN,
  testPageFileUrl,
  testRegistryEntryOf,
} from './testing.ts';

const REGISTRY_TOPIC = wireName(pluginsContract, 'registry');
const REPORT_METHOD = wireName(pluginsContract, 'reportPageStart');
const ACTIVATE_METHOD = wireName(pluginsContract, 'activate');
const EPOCH = 'boot-1';
const API = PLUGIN_API_LEVELS;
const RECONNECT_DELAY_MS = 1500;
const START_TIMEOUT_MS = 10_000;
const COMPONENT = 'alice.board/card';
const MICROTASK_TICKS = 10;

type Order = 'hosts-first' | 'activator-first';
const ORDERS: readonly Order[] = ['hosts-first', 'activator-first'];

function startWired(order: Order = 'hosts-first', builtIn: readonly BuiltInPlugin[] = []) {
  const root = createClientRoot();
  const modules = new Map<string, unknown>();
  const unreachable = new Set<string>();
  const imported = vi.fn<(url: string) => void>();
  const timers = new Map<number, () => void>();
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
  provideTestPageKernel(root, pluginTable);
  const { activator } = startPagePlugins(root, {
    pluginTable,
    importModule,
    isReachable: (url) => Promise.resolve(!unreachable.has(url)),
    afterDelay: (delayMs, callback) => {
      timers.set(delayMs, callback);
      return () => timers.delete(delayMs);
    },
    origin: TEST_PAGE_ORIGIN,
    builtIn,
    isUserGesture: () => false,
  });
  const kit = early ?? connect();
  let seq = 0;
  const handshake = (entries: readonly RegistryEntry[]): void => {
    kit.peer.accept({ plugins: [...entries], pluginApi: API, safeMode: false });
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
    pluginTable,
    activator,
    modules,
    unreachable,
    imported,
    handshake,
    push,
    fire,
    reports: () => requestsOf(REPORT_METHOD),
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

describe('前端部分的 ctx（需求 0248 A3）', () => {
  test('self 是它自己的；读 self.dataDir、ctx.secrets 的 put、list 都抛中文，await、JSON.stringify 不抛；两个插件各起各的', async () => {
    const wired = startWired();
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
});
