// 真的 ctx.hosts（HostsService）、真的 PageLoader 接在同一个根上，只有传输是假的（需求 0242）：注册表来了就按地址
// import、apply，换代数重起，撤掉就停，起没起好经 reportPageStart 报给 host；谁先建都一样
import { pluginsContract, wireName, type RegistryEntry } from '@openatelier/protocol';
import { PLUGIN_API_LEVELS, type Context } from '@openatelier/sdk';
import { describe, expect, test, vi } from 'vitest';
import { createTestHosts, TEST_ENDPOINT, type TestHosts } from '../hosts/testing.ts';
import { createClientRoot } from '../runtime/workbench-runtime.ts';
import { PageLoader } from './page-loader.ts';
import { PluginRoster } from './plugin-roster.ts';
import { TEST_PAGE_ORIGIN, testPageFileUrl, testRegistryEntryOf } from './testing.ts';

const REGISTRY_TOPIC = wireName(pluginsContract, 'registry');
const REPORT_METHOD = wireName(pluginsContract, 'reportPageStart');
const EPOCH = 'boot-1';
const API = { level: PLUGIN_API_LEVELS.page.level, min: PLUGIN_API_LEVELS.page.minLevel };
const RECONNECT_DELAY_MS = 1500;

type Order = 'hosts-first' | 'loader-first';
const ORDERS: readonly Order[] = ['hosts-first', 'loader-first'];

function startWired(order: Order) {
  const root = createClientRoot();
  const modules = new Map<string, unknown>();
  const imported = vi.fn<(url: string) => void>();
  const importModule = (url: string): Promise<unknown> => {
    imported(url);
    return modules.has(url)
      ? Promise.resolve(modules.get(url))
      : Promise.reject(new Error(`取不到 ${url}`));
  };
  const connect = (): TestHosts =>
    createTestHosts({ root, endpoint: { ...TEST_ENDPOINT, isLocal: true } });
  const early = order === 'hosts-first' ? connect() : undefined;
  const loader = new PageLoader(root, {
    roster: new PluginRoster(),
    origin: TEST_PAGE_ORIGIN,
    importModule,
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
  const reports = () =>
    kit.peer
      .requests()
      .filter((frame) => frame.method === REPORT_METHOD)
      .map((frame) => frame.input);
  return { ...kit, root, loader, modules, imported, handshake, push, reports };
}

function pluginOf(apply: (ctx: Context) => unknown, id = 'alice.board') {
  const entry = testRegistryEntryOf({ id, inject: [], apply });
  return { entry, module: { inject: [], apply } };
}

function expectNoErrors(wired: ReturnType<typeof startWired>): void {
  const errors = wired.root.logger.buffer.filter((message) => message.type === 'error');
  expect(errors).toEqual([]);
}

describe.each(ORDERS)('PageLoader 跟着本机 host 的注册表：%s', (order) => {
  test('握手带来的注册表：按同源地址 import、apply 一次，报「起好了」', async () => {
    const wired = startWired(order);
    const apply = vi.fn<(ctx: Context) => void>();
    const { entry, module } = pluginOf(apply);
    wired.modules.set(testPageFileUrl(entry), module);
    wired.handshake([entry]);
    await wired.loader.whenSettled();
    expect(wired.imported).toHaveBeenCalledWith(testPageFileUrl(entry));
    expect(apply).toHaveBeenCalledOnce();
    expect(wired.reports()).toEqual([
      expect.objectContaining({ id: entry.id, generation: 1, outcome: 'started' }),
    ]);
    expectNoErrors(wired);
  });

  test('换了代数：停旧的、按新地址起新的；撤掉就停', async () => {
    const wired = startWired(order);
    const dispose = vi.fn<() => void>();
    const apply = vi.fn<(ctx: Context) => void>((ctx) => {
      ctx.effect(() => dispose);
    });
    const { entry, module } = pluginOf(apply);
    const next = { ...entry, generation: 2 };
    wired.modules.set(testPageFileUrl(entry), module);
    wired.modules.set(testPageFileUrl(next), module);
    wired.handshake([entry]);
    await wired.loader.whenSettled();
    wired.push([next]);
    await wired.loader.whenSettled();
    expect(wired.imported).toHaveBeenLastCalledWith(testPageFileUrl(next));
    expect(apply).toHaveBeenCalledTimes(2);
    expect(dispose).toHaveBeenCalledOnce();
    wired.push([], [entry.id]);
    await wired.loader.whenSettled();
    expect(dispose).toHaveBeenCalledTimes(2);
    expectNoErrors(wired);
  });

  test('host 断线：起着的插件不动；重连按新握手的注册表', async () => {
    const wired = startWired(order);
    const apply = vi.fn<(ctx: Context) => void>();
    const { entry, module } = pluginOf(apply);
    wired.modules.set(testPageFileUrl(entry), module);
    wired.handshake([entry]);
    await wired.loader.whenSettled();
    wired.peer.socket().drop();
    await wired.loader.whenSettled();
    wired.scheduler.advance(RECONNECT_DELAY_MS);
    wired.handshake([entry]);
    await wired.loader.whenSettled();
    expect(apply).toHaveBeenCalledOnce();
    expectNoErrors(wired);
  });
});

describe('起不来的报给 host（需求 0242）', () => {
  test('取不到、入口形状不对：报 load-failed，别的插件照起', async () => {
    const wired = startWired('hosts-first');
    const missing = pluginOf(() => undefined, 'alice.missing').entry;
    const shapeless = pluginOf(() => undefined, 'alice.shapeless').entry;
    const apply = vi.fn<(ctx: Context) => void>();
    const fine = pluginOf(apply, 'alice.fine');
    wired.modules.set(testPageFileUrl(shapeless), { inject: [] });
    wired.modules.set(testPageFileUrl(fine.entry), fine.module);
    wired.handshake([missing, shapeless, fine.entry]);
    await wired.loader.whenSettled();
    expect(apply).toHaveBeenCalledOnce();
    expect(wired.reports()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'alice.missing',
          outcome: { failed: expect.objectContaining({ code: 'load-failed' }) },
        }),
        expect.objectContaining({
          id: 'alice.shapeless',
          outcome: { failed: expect.objectContaining({ code: 'load-failed' }) },
        }),
        expect.objectContaining({ id: 'alice.fine', outcome: 'started' }),
      ]),
    );
  });

  test('apply 抛错：报 apply-failed', async () => {
    const wired = startWired('hosts-first');
    const { entry, module } = pluginOf(() => {
      throw new Error('起不来');
    });
    wired.modules.set(testPageFileUrl(entry), module);
    wired.handshake([entry]);
    await wired.loader.whenSettled();
    expect(wired.reports()).toEqual([
      expect.objectContaining({
        outcome: { failed: { code: 'apply-failed', params: { message: '起不来' } } },
      }),
    ]);
  });

  test('地址里的 id、版本带中文、空格、+ 都各自编码', () => {
    const entry = { ...pluginOf(() => undefined).entry, version: '1.0.0-测试 版+3' };
    expect(testPageFileUrl(entry)).toBe(
      `${TEST_PAGE_ORIGIN}/plugins/alice.board/1.0.0-${encodeURIComponent('测试 版+3')}/~1/page.js`,
    );
  });
});
