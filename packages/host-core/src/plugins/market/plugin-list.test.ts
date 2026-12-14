import { hostIdSchema, type PluginList } from '@openatelier/protocol';
import { describe, expect, test } from 'vitest';
import type { InstalledState } from '../store/installed-record.ts';
import { pluginEntryOf } from './market-testing.ts';
import { listChangesOf, marketPluginOf, watchPluginList, type PluginView } from './plugin-list.ts';
import {
  damagedNoticesOf,
  derivedNoticesOf,
  NOTICE_CODES,
  PluginNotices,
  startupNoticesOf,
} from './plugin-notices.ts';
import { CARD, contributor, demoService, ECHO, SERVICE } from './world-testing.ts';

type InstalledPlugin = InstalledState['plugins'][string];

const CARD_V2 = contributor(CARD, 'official', {
  overrides: { version: '0.2.0-beta', parts: ['page', 'host'] },
});
const AT = '2026-12-11T00:00:00.000Z';

function installedVersion(name: string): InstalledPlugin['current'] {
  return {
    version: name,
    fingerprint: 'f',
    isProven: true,
    name: CARD_V2.manifest.name,
    confirmedCapabilities: 'c',
  };
}

function installedCard(changes: Partial<InstalledPlugin> = {}): InstalledPlugin {
  return {
    kind: 'official',
    origin: 'market',
    current: installedVersion('0.2.0-beta'),
    previous: installedVersion('0.1.0-beta'),
    isEnabled: true,
    ...changes,
  };
}

function viewOf(changes: Partial<PluginView> = {}): PluginView {
  return {
    id: CARD,
    installed: installedCard(),
    manifest: CARD_V2.manifest,
    latest: null,
    hasUpdate: false,
    isShadowedByRepo: false,
    isHeldBySafeMode: false,
    activation: 'active',
    world: [demoService(), CARD_V2],
    ...changes,
  };
}

describe('插件列表的一条（需求 0254 A13）', () => {
  test('安装包带的那一版（需求 0268）：有就写上，没带是 null', () => {
    expect(marketPluginOf(viewOf()).bundledVersion).toBeNull();
    expect(marketPluginOf(viewOf({ bundledVersion: '0.1.0-beta' })).bundledVersion).toBe(
      '0.1.0-beta',
    );
  });

  test('担的角色（需求 0279）：装着的取它自己的产物清单，没装的取总清单条目，都没有就不带', () => {
    const canvas = { ...CARD_V2.manifest, kind: 'system' as const, uiRole: 'canvas' as const };
    expect(marketPluginOf(viewOf({ manifest: canvas })).role).toBe('canvas');
    const listed: PluginView = {
      id: CARD,
      entry: pluginEntryOf(CARD, '0.3.0-beta', { kind: 'system', role: 'sidebar' }),
      latest: null,
      hasUpdate: false,
      isShadowedByRepo: false,
      isHeldBySafeMode: false,
      world: [],
    };
    expect(marketPluginOf(listed).role).toBe('sidebar');
    expect(marketPluginOf(viewOf())).not.toHaveProperty('role');
  });

  test('装着、登记着、在跑：版本、上一个、来源、几部分、加了什么、要什么、能力行都对', () => {
    const plugin = marketPluginOf(viewOf());
    expect(plugin).toMatchObject({
      id: CARD,
      kind: 'official',
      origin: 'market',
      version: '0.2.0-beta',
      previousVersion: '0.1.0-beta',
      isTrial: false,
      isEnabled: true,
      state: 'running',
      activation: 'active',
      bundledVersion: null,
      hasPage: true,
      hasHost: true,
      contributes: { extensions: { [`${SERVICE}/greeters`]: 1 } },
      requires: { services: { [ECHO]: { version: '1.1', optional: false } } },
    });
    expect(plugin.capabilities.map(({ risk }) => risk)).toEqual(['mid', 'low']);
    expect(plugin).not.toHaveProperty('uninstalled');
  });

  test('状态：换上中 updating（带操作）；停用 disabled；要的服务没人提供 waiting；版本不够 incompatible', () => {
    const swapping = marketPluginOf(
      viewOf({
        operation: {
          id: 'op',
          pluginIds: [CARD],
          signal: new AbortController().signal,
          step: { kind: 'swapping' },
        },
      }),
    );
    expect(swapping).toMatchObject({
      state: 'updating',
      operation: { id: 'op', kind: 'swapping' },
    });
    const disabled = installedCard({ isEnabled: false, disabledReason: 'you' });
    expect(marketPluginOf(viewOf({ installed: disabled }))).toMatchObject({
      state: 'disabled',
      disabledReason: 'you',
    });
    expect(marketPluginOf(viewOf({ world: [CARD_V2] })).state).toBe('incompatible');
    const onlyService = contributor(CARD, 'official', {
      overrides: { requires: { services: { [ECHO]: '1.1' } } },
    });
    expect(
      marketPluginOf(viewOf({ manifest: onlyService.manifest, world: [onlyService] })).state,
    ).toBe('waiting');
    expect(marketPluginOf(viewOf({ world: [demoService({ echo: '1.0' }), CARD_V2] })).state).toBe(
      'incompatible',
    );
  });

  test('加载前没核过（需求 0260）：文件坏了 damaged、接口级别对不上 incompatible，原因带时间写进 problem；停用着的照旧 disabled', () => {
    const tampered = {
      id: CARD,
      version: '0.2.0-beta',
      problem: { code: 'files-tampered', params: { reason: 'file-hash', file: 'page.js' } },
      at: AT,
    };
    expect(marketPluginOf(viewOf({ loadProblem: tampered }))).toMatchObject({
      state: 'damaged',
      problem: { code: 'files-tampered', params: { reason: 'file-hash', file: 'page.js' }, at: AT },
    });
    const tooNew = { ...tampered, problem: { code: 'api-too-new' } };
    expect(marketPluginOf(viewOf({ loadProblem: tooNew })).state).toBe('incompatible');
    const disabled = installedCard({ isEnabled: false, disabledReason: 'you' });
    expect(marketPluginOf(viewOf({ installed: disabled, loadProblem: tampered })).state).toBe(
      'disabled',
    );
  });

  test('运行中的问题（需求 0262：shared.js 登记不上、口子条目被拒）：状态照旧，problem 写它；installed.json、加载前没核过的问题在前', () => {
    const rejected = {
      code: 'extension-rejected',
      params: { point: 'openatelier.demo-service/greeters', entry: 'hi', reason: 'not-required' },
      at: AT,
    };
    const plugin = marketPluginOf(viewOf({ runningProblem: rejected }));
    expect(plugin.state).toBe('running');
    expect(plugin.problem).toEqual(rejected);
    const crashed = { code: 'apply-failed', at: AT };
    expect(
      marketPluginOf(
        viewOf({ installed: installedCard({ problem: crashed }), runningProblem: rejected }),
      ).problem,
    ).toEqual(crashed);
  });

  test('开发版里被仓库插件顶替（需求 0260，设计第 14.4、14.6 节）：shadowed、shadowedBy repo；不当成文件坏了，停用着的、记着没核过的也一样', () => {
    const tampered = {
      id: CARD,
      version: '0.2.0-beta',
      problem: { code: 'files-tampered' },
      at: AT,
    };
    const shadowed = marketPluginOf(viewOf({ isShadowedByRepo: true }));
    expect(shadowed).toMatchObject({ state: 'shadowed', shadowedBy: 'repo' });
    expect(shadowed.problem).toBeUndefined();
    const disabled = installedCard({ isEnabled: false, disabledReason: 'you' });
    expect(
      marketPluginOf(viewOf({ isShadowedByRepo: true, installed: disabled, loadProblem: tampered }))
        .state,
    ).toBe('shadowed');
    expect(marketPluginOf(viewOf())).not.toHaveProperty('shadowedBy');
  });

  test('以安全模式启动、这次没起的：状态是 safe-mode；停用着的照旧是 disabled、坏了的照实写（需求 0267）', () => {
    expect(marketPluginOf(viewOf({ isHeldBySafeMode: true })).state).toBe('safe-mode');
    const tampered = {
      id: CARD,
      version: '0.2.0-beta',
      problem: { code: 'files-tampered' },
      at: AT,
    };
    expect(marketPluginOf(viewOf({ isHeldBySafeMode: true, loadProblem: tampered })).state).toBe(
      'damaged',
    );
    const disabled = installedCard({ isEnabled: false, disabledReason: 'you' });
    expect(marketPluginOf(viewOf({ isHeldBySafeMode: true, installed: disabled })).state).toBe(
      'disabled',
    );
  });

  test('没装、总清单里有：没有 version，名字和几部分取条目，latest 照给', () => {
    const entry = pluginEntryOf(CARD, '0.2.0-beta', { hasHost: true });
    const latest = {
      version: '0.2.0-beta',
      publishedAt: AT,
      size: 1,
      minApp: '0.0.1-beta',
      changes: [],
      capabilities: [],
      isInstallable: true,
      requires: { plugins: {} },
    };
    const plugin = marketPluginOf({
      id: CARD,
      entry,
      latest,
      hasUpdate: false,
      isShadowedByRepo: false,
      isHeldBySafeMode: false,
      world: [],
    });
    expect(plugin).toMatchObject({
      name: entry.name,
      kind: 'official',
      hasHost: true,
      latest,
      hasUpdate: false,
    });
    expect(plugin).not.toHaveProperty('version');
  });

  test('装着旧版、总清单里是新版：要求取装着那一版自己的清单，新版要的系统插件只在 latest 里（不拿新版的要求当在用的）', () => {
    const entry = pluginEntryOf(CARD, '0.3.0-beta', {
      requires: {
        services: { [`${SERVICE}/other`]: '2.0' },
        plugins: { [SERVICE]: { minVersion: '0.3.0-beta', optional: false } },
      },
    });
    const latest = {
      version: '0.3.0-beta',
      publishedAt: AT,
      size: 1,
      minApp: '0.0.1-beta',
      changes: [],
      capabilities: [],
      isInstallable: true,
      requires: { plugins: entry.requires.plugins },
    };
    const plugin = marketPluginOf(viewOf({ entry, latest, hasUpdate: true }));
    expect(plugin.requires).toEqual({
      services: { [ECHO]: { version: '1.1', optional: false } },
      extensionPoints: CARD_V2.manifest.requires?.extensionPoints,
      plugins: {},
    });
    expect(plugin.latest?.requires.plugins).toEqual({
      [SERVICE]: { minVersion: '0.3.0-beta', optional: false },
    });
  });

  test('卸载过的个人插件：名字、图标取卸载记录，带「以前装过」，latest 是 null', () => {
    const plugin = marketPluginOf({
      id: 'tester.greeter-new',
      uninstalled: {
        kind: 'personal',
        name: '新的打招呼',
        icon: 'hand',
        lastVersion: '0.1.0',
        at: AT,
      },
      latest: null,
      hasUpdate: false,
      isShadowedByRepo: false,
      isHeldBySafeMode: false,
      world: [],
    });
    expect(plugin).toMatchObject({
      kind: 'personal',
      name: '新的打招呼',
      icon: 'hand',
      uninstalled: { lastVersion: '0.1.0', at: AT },
      latest: null,
    });
  });
});

// 一份只有演示卡的插件列表：比增量、订列表都从它起
function listBase(): PluginList {
  return {
    hostId: hostIdSchema.parse('host-1'),
    app: {
      version: '1.0.0-beta',
      pluginApi: { host: { level: 2, minLevel: 2 }, page: { level: 2, minLevel: 2 } },
    },
    index: { fetchedAt: null, sequence: null, isChecking: false },
    source: 'github.com/WolffyCode/OpenAtelier',
    plugins: [marketPluginOf(viewOf())],
    notices: [],
  };
}

describe('插件列表的增量', () => {
  const base = listBase();

  test('没变是 undefined；整条变了的放 changed、不在了的放 removed；提示变了整份给', () => {
    expect(listChangesOf(base, structuredClone(base))).toBeUndefined();
    const disabled = marketPluginOf(viewOf({ installed: installedCard({ isEnabled: false }) }));
    const notice = { id: 'n', problem: { code: NOTICE_CODES.uninstalled, at: AT } };
    expect(listChangesOf(base, { ...base, plugins: [disabled], notices: [notice] })).toEqual({
      notices: [notice],
      changed: [disabled],
      removed: [],
    });
    expect(listChangesOf(base, { ...base, plugins: [] })).toEqual({ changed: [], removed: [CARD] });
  });
});

// 来源由测试推：每次 snapshot 都记一次、等测试放行
function slowList(base: PluginList) {
  const listeners = new Set<() => void>();
  const pending: (() => void)[] = [];
  const failing = new Set<number>();
  let snapshots = 0;
  const list = {
    snapshot: async (): Promise<PluginList> => {
      snapshots += 1;
      const take = snapshots;
      await new Promise<void>((resolve) => pending.push(resolve));
      if (failing.has(take)) {
        throw new Error(`第 ${String(take)} 次读盘出错`);
      }
      return {
        ...base,
        plugins: base.plugins.map((plugin) => ({ ...plugin, name: `第 ${String(take)} 次` })),
      };
    },
    onChange: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return {
    list,
    change: () => listeners.forEach((listener) => listener()),
    // 放行最早的那次 snapshot，等它后面能走的都走完
    release: async () => {
      await new Promise((resolve) => setImmediate(resolve));
      pending.shift()?.();
      await new Promise((resolve) => setImmediate(resolve));
    },
    snapshots: () => snapshots,
    // 第几次 snapshot 读盘出错
    failSnapshot: (take: number) => failing.add(take),
  };
}

describe('订插件列表（watchPluginList，需求 0262）', () => {
  const base = listBase();
  const quiet = { warn: () => undefined };

  test('这次拼不出：写一条警告、不推；推给订阅方出错也只写警告；之后的变化照常拼、照常推', async () => {
    const source = slowList(base);
    const pushed: unknown[] = [];
    const warnings: string[] = [];
    let isPushBroken = false;
    const watching = watchPluginList(
      source.list,
      (changes) => {
        if (isPushBroken) {
          throw new Error('订阅断了');
        }
        pushed.push(changes);
      },
      {
        warn: (format: unknown, ...params: unknown[]) =>
          warnings.push([format, ...params].join(' ')),
      },
    );
    await source.release();
    await watching;
    source.failSnapshot(2);
    source.change();
    await source.release();
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('第 2 次读盘出错');
    expect(pushed).toEqual([]);
    isPushBroken = true;
    source.change();
    await source.release();
    expect(warnings).toHaveLength(2);
    expect(warnings[1]).toContain('订阅断了');
    isPushBroken = false;
    source.change();
    await source.release();
    expect(pushed).toEqual([
      expect.objectContaining({ changed: [expect.objectContaining({ name: '第 4 次' })] }),
    ]);
  });

  test('拼的时候来了很多次变化：拼完只再拼一次，推最新的那份；开场时的变化也补拼', async () => {
    const source = slowList(base);
    const pushed: unknown[] = [];
    const watching = watchPluginList(source.list, (changes) => pushed.push(changes), quiet);
    source.change();
    await source.release();
    const { opening } = await watching;
    expect(opening.plugins[0]?.name).toBe('第 1 次');
    // 开场时来的那次变化：补拼一次
    expect(source.snapshots()).toBe(2);
    for (let times = 0; times < 100; times += 1) {
      source.change();
    }
    await source.release();
    expect(source.snapshots()).toBe(3);
    await source.release();
    expect(source.snapshots()).toBe(3);
    expect(pushed).toHaveLength(2);
    expect(pushed.at(-1)).toMatchObject({ changed: [{ name: '第 3 次' }] });
  });
});

function isWithdrawn(notice: { readonly problem: { readonly code: string } }): boolean {
  return notice.problem.code === NOTICE_CODES.withdrawn;
}

describe('插件提示（需求 0254 出入第 1 条）', () => {
  const withdrawnAt = { withdrawalOf: () => ({ reason: '有问题', at: AT }) };
  const nothingWithdrawn = { withdrawalOf: () => undefined };

  test('按 installed.json 和总清单算：自动换回过、起不来停用了、撤回了；同一件事 id 不变', () => {
    const state: InstalledState = {
      format: 1,
      plugins: {
        [SERVICE]: {
          ...installedCard(),
          kind: 'system',
          fallback: {
            bad: '0.3.0-beta',
            now: 'previous',
            problem: { code: 'apply-failed', at: AT },
            step: 1,
          },
        },
        [CARD]: installedCard({
          isEnabled: false,
          disabledReason: 'problem',
          problem: { code: 'apply-failed', at: AT },
        }),
      },
      uninstalled: {},
    };
    const codes = derivedNoticesOf(state, nothingWithdrawn).map(({ problem }) => problem.code);
    expect(codes).toEqual([NOTICE_CODES.fallback, NOTICE_CODES.disabledByProblem]);
    const again = derivedNoticesOf(state, withdrawnAt);
    expect(again.filter((notice) => !isWithdrawn(notice)).map(({ id }) => id)).toEqual(
      derivedNoticesOf(state, nothingWithdrawn).map(({ id }) => id),
    );
    expect(again.filter(isWithdrawn).map(({ problem }) => problem.params)).toEqual([
      { version: '0.2.0-beta', reason: '有问题' },
      { version: '0.2.0-beta', reason: '有问题' },
    ]);
  });

  test('系统插件因文件被改过换回（需求 0260 一审 M1）：fallback 提示带上原因的参数（reason、file），页面才写得全', () => {
    const problem = {
      code: 'files-tampered',
      params: { reason: 'file-hash', file: 'host.js' },
      at: AT,
    };
    const state: InstalledState = {
      format: 1,
      plugins: {
        [SERVICE]: {
          ...installedCard(),
          kind: 'system',
          fallback: { bad: '0.3.0-beta', now: 'previous', problem, step: 1 },
        },
      },
      uninstalled: {},
    };
    expect(derivedNoticesOf(state, { withdrawalOf: () => undefined })[0]?.problem).toEqual({
      code: NOTICE_CODES.fallback,
      params: {
        reason: 'file-hash',
        file: 'host.js',
        bad: '0.3.0-beta',
        version: '0.2.0-beta',
        cause: 'files-tampered',
      },
      at: AT,
    });
  });

  test('换回了哪一份就用哪个码（需求 0271）：上一个 fallback、软件自带的 fallback-bundled、没得换 fallback-none', () => {
    const problem = { code: 'apply-failed', at: AT };
    const fallenBack = (now: 'previous' | 'bundled' | 'none') => ({
      ...installedCard(),
      kind: 'system' as const,
      fallback: { bad: '0.3.0-beta', now, problem, step: 1 as const },
    });
    const state: InstalledState = {
      format: 1,
      plugins: { a: fallenBack('previous'), b: fallenBack('bundled'), c: fallenBack('none') },
      uninstalled: {},
    };
    const notices = derivedNoticesOf(state, { withdrawalOf: () => undefined });
    expect(notices.map(({ problem: shown }) => shown.code)).toEqual([
      NOTICE_CODES.fallback,
      NOTICE_CODES.fallbackBundled,
      NOTICE_CODES.fallbackNone,
    ]);
    expect(notices[1]?.problem.params).toMatchObject({ bad: '0.3.0-beta', version: '0.2.0-beta' });
  });

  test('启动时发生的事（需求 0260 一审 S4）：移除了的系统插件各一条；换回时坏的那份没进废纸篓，出一条「有 N 个文件夹没能移进废纸篓」；都没有就没有', () => {
    expect(
      startupNoticesOf({
        isStoreReset: false,
        removed: [{ id: SERVICE, name: { 'zh-CN': '演示服务', en: 'Demo service' } }],
        applied: [],
        pendingTrash: 1,
      }),
    ).toEqual([
      { pluginId: SERVICE, problem: { code: NOTICE_CODES.removed, params: { name: '演示服务' } } },
      { problem: { code: NOTICE_CODES.pendingTrash, params: { count: 1 } } },
    ]);
    expect(
      startupNoticesOf({ isStoreReset: false, removed: [], applied: [], pendingTrash: 0 }),
    ).toEqual([]);
  });

  test('启动时插件仓的记录读不出、从头重来了（需求 0278）：一条 store-reset，跟哪个插件都无关，排最前', () => {
    expect(
      startupNoticesOf({
        isStoreReset: true,
        removed: [],
        applied: [
          {
            id: SERVICE,
            name: { 'zh-CN': '演示服务', en: 'Demo service' },
            version: '0.2.0-beta',
            reason: 'newer',
          },
        ],
        pendingTrash: 0,
      }).map(({ problem }) => problem.code),
    ).toEqual([NOTICE_CODES.storeReset, NOTICE_CODES.bundledApplied]);
    expect(
      startupNoticesOf({ isStoreReset: true, removed: [], applied: [], pendingTrash: 0 }),
    ).toEqual([{ problem: { code: NOTICE_CODES.storeReset } }]);
  });

  test('启动时换上了软件自带的那一版（需求 0268）：各一条 bundled-applied，带名字、版本和为什么换', () => {
    expect(
      startupNoticesOf({
        isStoreReset: false,
        removed: [],
        applied: [
          {
            id: SERVICE,
            name: { 'zh-CN': '演示服务', en: 'Demo service' },
            version: '0.2.0-beta',
            reason: 'incompatible',
          },
        ],
        pendingTrash: 0,
      }),
    ).toEqual([
      {
        pluginId: SERVICE,
        problem: {
          code: NOTICE_CODES.bundledApplied,
          params: { name: '演示服务', version: '0.2.0-beta', reason: 'incompatible' },
        },
      },
    ]);
  });

  test('加载前文件坏了的各一条 damaged（需求 0260）：带版本、原因码和原因的参数，id 由插件和版本定；接口级别对不上的不出', () => {
    const tampered = {
      id: CARD,
      version: '0.2.0-beta',
      problem: { code: 'files-tampered', params: { reason: 'file-hash', file: 'page.js' } },
      at: AT,
    };
    const tooNew = { ...tampered, id: SERVICE, problem: { code: 'api-too-new' } };
    expect(damagedNoticesOf([tampered, tooNew])).toEqual([
      {
        id: `${NOTICE_CODES.damaged}:${CARD}:0.2.0-beta`,
        pluginId: CARD,
        problem: {
          code: NOTICE_CODES.damaged,
          params: {
            reason: 'file-hash',
            file: 'page.js',
            version: '0.2.0-beta',
            cause: 'files-tampered',
          },
          at: AT,
        },
      },
    ]);
  });

  test('发生的事记下、关掉的这次运行不再出（算出来的也一样）；变了就通知', () => {
    const notices = new PluginNotices(() => Date.parse(AT));
    let changes = 0;
    notices.onChange(() => {
      changes += 1;
    });
    notices.add({ pluginId: CARD, problem: { code: NOTICE_CODES.uninstalled } });
    const derived = [{ id: 'fallback:x', problem: { code: NOTICE_CODES.fallback, at: AT } }];
    const [added] = notices.current([]);
    expect(added).toMatchObject({
      pluginId: CARD,
      problem: { code: NOTICE_CODES.uninstalled, at: AT },
    });
    notices.dismiss(added?.id ?? '');
    notices.dismiss('fallback:x');
    expect(notices.current(derived)).toEqual([]);
    expect(changes).toBe(3);
  });
});
