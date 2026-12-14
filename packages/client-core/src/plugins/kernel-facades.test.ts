// 内核页面侧门面的实现（需求 0283、0284、0270、0291）：服务不在时怎么答；配置门面按调用方核权限；软件更新的装、退回要亲手点。插件表、外观在服务在时的行为由设置「界面插件」
// 页、外观页的测试经门面验
import { defineConfig, resolveConfig, type ConfigScope } from '@openatelier/config';
import {
  hostIdSchema,
  shellClientConfigRules,
  type ConfigChange,
  type HostId,
  type JsonValue,
  type PluginKind,
} from '@openatelier/protocol';
import {
  APP_UPDATE_NOT_CONNECTED,
  clientAppUpdateContract,
  clientConfigContract,
  generalConfig,
  pageContractOf,
  PLUGIN_MARKET_NOT_CONNECTED,
  pluginMarketContract,
  type AppUpdateDesktopActions,
  type AppUpdateView,
  type ConfigStore,
  type HostConnectionInfo,
  type HostConnectionState,
  type ScopedConfigStore,
} from '@openatelier/sdk';
import { z } from 'zod';
import { Context as RootContext } from 'cordis';
import { describe, expect, test, vi } from 'vitest';
import type { AppUpdateCalls, AppUpdateEntry } from '../app-update/app-update-service.ts';
import { lightTheme } from '../appearance/themes/light.ts';
import { ThemeRegistryService } from '../registries/theme-registry.ts';
import { TEST_HOST_ID } from '../hosts/testing.ts';
import {
  appearanceFacadeOf,
  appUpdateFacadeOf,
  clientConfigFacadeOf,
  hostsFacadeOf,
  pluginMarketFacadeOf,
  pluginMarketProviderOf,
} from './kernel-facades.ts';
import { PluginMarketService } from './plugin-market-service.ts';
import { PluginTable } from './plugin-table.ts';
import { ShellServices, type ShellCaller } from './shell-services.ts';
import { testRegistryEntryOf } from './testing.ts';

describe('内核页面侧门面（需求 0283）', () => {
  test('插件表：没有插件市场时当没连上，订阅不出错，发操作回 UNAVAILABLE', async () => {
    const facade = pluginMarketFacadeOf({
      market: () => undefined,
      pluginTable: new PluginTable(),
    });
    expect(facade.view()).toBe(PLUGIN_MARKET_NOT_CONNECTED);
    expect(() => facade.subscribe(() => undefined)()).not.toThrow();
    await expect(
      facade.call('reload', { hostId: TEST_HOST_ID, id: 'alice.demo' }),
    ).rejects.toMatchObject({
      code: 'UNAVAILABLE',
    });
  });

  test('插件表：清单里往设置挂的条目按登记着的插件交出来，带种类和名字；插件表变了照常通知（需求 0270）', () => {
    const pluginTable = new PluginTable();
    const facade = pluginMarketFacadeOf({ market: () => undefined, pluginTable });
    const listener = vi.fn<() => void>();
    const stop = facade.subscribe(listener);
    const notes = {
      id: 'tester.notes/settings',
      place: { kind: 'page', group: 'components' },
      title: '笔记',
      content: 'tester.notes/settings',
    } as const;
    pluginTable.apply([
      {
        entry: testRegistryEntryOf({
          id: 'tester.notes',
          settingsTabs: [notes],
          apply: () => undefined,
        }),
        hostId: null,
      },
      { entry: testRegistryEntryOf({ id: 'tester.plain', apply: () => undefined }), hostId: null },
    ]);
    expect(listener).toHaveBeenCalled();
    expect(facade.settingsTabs()).toEqual([
      { pluginId: 'tester.notes', kind: 'personal', name: 'tester.notes', tabs: [notes] },
    ]);
    pluginTable.apply([]);
    expect(facade.settingsTabs()).toEqual([]);
    stop();
  });

  test('外观：外观服务还没放上时读现在的外观回 UNAVAILABLE，主题表照读、变了照通知', () => {
    const themes = new ThemeRegistryService(new RootContext(), new PluginTable());
    const facade = appearanceFacadeOf(themes, () => undefined);
    const listener = vi.fn<() => void>();
    const stop = facade.subscribe(listener);
    themes.register(lightTheme);
    expect(facade.themes()).toEqual([lightTheme]);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(() => facade.current()).toThrow(expect.objectContaining({ code: 'UNAVAILABLE' }));
    stop();
  });
});

const notesConfig = defineConfig({
  category: 'alice.notes',
  scope: 'device',
  version: 1,
  schema: z.object({ isPinned: z.boolean().default(false) }),
});

const machineConfig = defineConfig({
  category: 'machine',
  scope: 'host',
  version: 1,
  schema: z.object({ name: z.string().default('本机') }),
});

const OTHER_HOST = hostIdSchema.parse('host-b');
const START_FIRST: ConfigChange[] = [{ op: 'set', path: ['startup'], value: 'first-canvas' }];

// 内存里的配置：两种范围各一份，只认本机 host；记下每次改的是哪一类
function memoryStore() {
  const values = new Map<string, Record<string, JsonValue>>();
  const updated: string[] = [];
  const listeners = new Set<() => void>();
  const scopeOf = <Scope extends ConfigScope>(): ScopedConfigStore<Scope> => ({
    get: (config) => resolveConfig(config, values.get(config.category) ?? {}),
    problems: () => [],
    watch: (_config, listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    update: async (config, changes) => {
      updated.push(config.category);
      // 测试里只改第一层的一项
      const next = { ...values.get(config.category) };
      for (const change of changes) {
        const key = change.path.join('.');
        if (change.op === 'set') {
          next[key] = change.value;
        } else {
          Reflect.deleteProperty(next, key);
        }
      }
      values.set(config.category, next);
      listeners.forEach((listener) => listener());
    },
  });
  const store: ConfigStore = {
    ...scopeOf<'device'>(),
    forHost: (hostId: HostId) => {
      if (hostId !== TEST_HOST_ID) {
        throw new Error('配置只跟着本机 host；要等多主机那一版');
      }
      return scopeOf<'host'>();
    },
  };
  return { store, updated };
}

// 配置门面挂在内核上，按 `caller` 调；门面跟插件经中介拿到的同一种
function configFacadeAs(caller: ShellCaller, store: ConfigStore | undefined) {
  const shell = new ShellServices(new RootContext());
  shell.provide(
    clientConfigContract,
    clientConfigFacadeOf(() => store),
  );
  return shell.facade(clientConfigContract, () => caller);
}

// 调门面的插件这一代
function callerOf(id: string, kind: PluginKind): ShellCaller {
  return { id, kind, version: '1.0.0', generation: 1 };
}

describe('插件表和市场按调用方建（需求 0269，一审 S2）', () => {
  test('插件（设置）确认的，换好以后这个窗口重新载入界面；内核自己（安全模式页）确认的不算', async () => {
    const root = new RootContext();
    const market = new PluginMarketService(root, { isUserGesture: () => true });
    const call = vi.spyOn(market, 'call').mockResolvedValue({});
    const shell = new ShellServices(root);
    shell.provide(
      pluginMarketContract,
      pluginMarketProviderOf({ market: () => market, pluginTable: new PluginTable() }),
    );
    const input = { hostId: TEST_HOST_ID, id: 'alice.demo' };
    await shell.kernelFacade(pluginMarketContract).call('reload', input);
    expect(call).toHaveBeenLastCalledWith('reload', input, { shouldReloadUiHere: false });
    const settings = callerOf('openatelier.settings', 'system');
    await shell.facade(pluginMarketContract, () => settings).call('reload', input);
    expect(call).toHaveBeenLastCalledWith('reload', input, { shouldReloadUiHere: true });
  });
});

const CANVAS = callerOf('openatelier.canvas', 'system');

describe('配置门面 openatelier.shell/client-config（需求 0284）', () => {
  test('系统插件读、订、改核心分类，都转给配置服务；改了订的人收到通知', async () => {
    const { store, updated } = memoryStore();
    const config = configFacadeAs(CANVAS, store);
    expect(config.get(generalConfig).startup).toBe('last-canvas');
    const listener = vi.fn<() => void>();
    const stop = config.watch(generalConfig, listener);
    await config.update(generalConfig, START_FIRST);
    expect(config.get(generalConfig).startup).toBe('first-canvas');
    expect(listener).toHaveBeenCalledTimes(1);
    expect(updated).toEqual(['general']);
    expect(config.problems(generalConfig)).toEqual([]);
    stop();
  });

  test('按调用的那个插件核：别的插件的分类读不了、改不了；内核自己调不限', async () => {
    const { store, updated } = memoryStore();
    const config = configFacadeAs(CANVAS, store);
    expect(() => config.get(notesConfig)).toThrow(
      expect.objectContaining({ code: 'PERMISSION_DENIED' }),
    );
    await expect(
      config.update(notesConfig, [{ op: 'set', path: ['isPinned'], value: true }]),
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(updated).toEqual([]);
    const owner = configFacadeAs(callerOf('alice.notes', 'system'), store);
    expect(owner.get(notesConfig).isPinned).toBe(false);
    expect(configFacadeAs(undefined, store).get(notesConfig).isPinned).toBe(false);
  });

  test('主机范围的要经 forHost 写明哪台；不是本机 host 照配置服务的规矩抛', async () => {
    const { store, updated } = memoryStore();
    const config = configFacadeAs(CANVAS, store);
    const machine = config.forHost(TEST_HOST_ID);
    expect(machine.get(machineConfig).name).toBe('本机');
    await machine.update(machineConfig, [{ op: 'set', path: ['name'], value: '书房' }]);
    expect(machine.get(machineConfig).name).toBe('书房');
    expect(updated).toEqual(['machine']);
    expect(() => config.forHost(OTHER_HOST)).toThrow('要等多主机那一版');
  });

  test('配置服务还没放上（只测外壳）：读到默认值、订不出错，改回 UNAVAILABLE', async () => {
    const config = configFacadeAs(CANVAS, undefined);
    expect(config.get(generalConfig).startup).toBe('last-canvas');
    expect(() => config.watch(generalConfig, () => undefined)()).not.toThrow();
    await expect(config.update(generalConfig, START_FIRST)).rejects.toMatchObject({
      code: 'UNAVAILABLE',
    });
  });

  test('只给系统插件：官方插件调被拒', () => {
    const { store } = memoryStore();
    const config = configFacadeAs(callerOf('alice.notes', 'official'), store);
    expect(() => config.get(generalConfig)).toThrow(
      expect.objectContaining({ code: 'PERMISSION_DENIED' }),
    );
    // 规则里写的就是只给系统插件
    expect(pageContractOf(shellClientConfigRules).allow).toEqual(['system']);
  });
});

// 本机那一条连接，在给定的状态
function connectionOf(state: HostConnectionState): HostConnectionInfo {
  return {
    address: 'ws://127.0.0.1:1/ws',
    hostId: TEST_HOST_ID,
    state,
    isLocal: true,
    nextRetryAt: null,
    hostEpoch: null,
    hostVersion: null,
    dataDirectory: null,
    hostName: null,
    services: {},
    plugins: null,
    pluginApi: null,
    safeMode: null,
    uiGroup: null,
    rejection: null,
  };
}

describe('主机门面 openatelier.shell/hosts（需求 0270）', () => {
  test('本机是哪台、按 hostId 取连接状态；断了 id 还在、状态是 offline，变了通知', () => {
    let local = connectionOf('online');
    const listeners = new Set<() => void>();
    const facade = hostsFacadeOf(
      () => ({
        local: () => local,
        get: (hostId) => (hostId === local.hostId ? local : undefined),
        list: () => [local],
        subscribe: (listener) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      }),
      undefined,
    );
    const listener = vi.fn<() => void>();
    const stop = facade.subscribe(listener);
    expect(facade.localId()).toBe(TEST_HOST_ID);
    expect(facade.hostIds()).toEqual([TEST_HOST_ID]);
    expect(facade.state(TEST_HOST_ID)).toBe('online');
    expect(facade.state(hostIdSchema.parse('h_其它'))).toBeUndefined();

    local = connectionOf('offline');
    listeners.forEach((each) => each());
    expect(facade.localId()).toBe(TEST_HOST_ID);
    expect(facade.state(TEST_HOST_ID)).toBe('offline');
    expect(listener).toHaveBeenCalledTimes(1);
    stop();
    expect(listeners.size).toBe(0);
  });

  test('列出主机（需求 0303）：登记过、连上过的按登记的先后；还没连上过（没有 hostId）的不列', () => {
    const other = { ...connectionOf('offline'), hostId: hostIdSchema.parse('h_其它') };
    const notYet = { ...connectionOf('connecting'), hostId: null };
    const facade = hostsFacadeOf(
      () => ({
        ...singleHost(connectionOf('online')),
        list: () => [connectionOf('online'), notYet, other],
      }),
      undefined,
    );
    expect(facade.hostIds()).toEqual([TEST_HOST_ID, other.hostId]);
  });

  test('没有主机连接服务（只测外壳）：当一台都没连过，订阅不报错', () => {
    const facade = hostsFacadeOf(() => undefined, undefined);
    expect(facade.localId()).toBeNull();
    expect(facade.hostIds()).toEqual([]);
    expect(facade.state(TEST_HOST_ID)).toBeUndefined();
    expect(() => facade.subscribe(() => undefined)()).not.toThrow();
    expect(facade.overview(TEST_HOST_ID)).toBeUndefined();
    expect(facade.canRevealDataDirectory(TEST_HOST_ID)).toBe(false);
  });

  test('概览（需求 0288、0300）：握手时报的版本、安全模式、数据目录、机器名、接口级别；没握手过是 undefined', () => {
    const pluginApi = { host: { level: 1, minLevel: 1 }, page: { level: 2, minLevel: 1 } };
    const shaken: HostConnectionInfo = {
      ...connectionOf('offline'),
      hostVersion: '1.0.0-beta',
      safeMode: false,
      dataDirectory: '/tmp/openatelier-test-home',
      hostName: 'MacBook Pro',
      pluginApi,
    };
    const facade = hostsFacadeOf(() => singleHost(shaken), undefined);
    expect(facade.overview(TEST_HOST_ID)).toEqual({
      version: '1.0.0-beta',
      isSafeMode: false,
      dataDirectory: '/tmp/openatelier-test-home',
      name: 'MacBook Pro',
      pluginApi,
    });
    const notYet = hostsFacadeOf(() => singleHost(connectionOf('connecting')), undefined);
    expect(notYet.overview(TEST_HOST_ID)).toBeUndefined();
  });

  test('在访达里显示数据目录（需求 0288）：只有本机、而且在 Mac 客户端里；别的回 UNAVAILABLE、不调主进程', () => {
    const reveal = vi.fn<() => void>();
    const local = hostsFacadeOf(() => singleHost(connectionOf('online')), reveal);
    expect(local.canRevealDataDirectory(TEST_HOST_ID)).toBe(true);
    local.revealDataDirectory(TEST_HOST_ID);
    expect(reveal).toHaveBeenCalledTimes(1);

    const other = hostIdSchema.parse('h_其它');
    expect(local.canRevealDataDirectory(other)).toBe(false);
    expect(() => local.revealDataDirectory(other)).toThrow(
      expect.objectContaining({ code: 'UNAVAILABLE' }),
    );
    const browser = hostsFacadeOf(() => singleHost(connectionOf('online')), undefined);
    expect(browser.canRevealDataDirectory(TEST_HOST_ID)).toBe(false);
    expect(() => browser.revealDataDirectory(TEST_HOST_ID)).toThrow(
      expect.objectContaining({ code: 'UNAVAILABLE' }),
    );
    expect(reveal).toHaveBeenCalledTimes(1);
  });
});

// 只有本机一台，连接不变
function singleHost(info: HostConnectionInfo) {
  return {
    local: () => info,
    get: (hostId: HostId) => (hostId === info.hostId ? info : undefined),
    list: () => [info],
    subscribe: () => () => undefined,
  };
}

const VIEW_WITH_RELEASE: AppUpdateView = {
  state: { phase: 'available', current: '1.0.0-beta' },
  signal: 'info',
  isCanvasClearedByInstall: false,
  isCanvasClearedBySwapBack: false,
};

/** 一份软件更新入口：方法都记下调用；`hasDesktop` 为假时当浏览器页面，没有主进程。 */
function updateEntryOf(options: { readonly hasDesktop: boolean }) {
  const listeners = new Set<() => void>();
  const service = {
    current: vi.fn<AppUpdateCalls['current']>(() => VIEW_WITH_RELEASE),
    subscribe: vi.fn<AppUpdateCalls['subscribe']>((listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }),
    check: vi.fn<AppUpdateCalls['check']>(() => Promise.resolve()),
    download: vi.fn<AppUpdateCalls['download']>(() => Promise.resolve()),
    cancelDownload: vi.fn<AppUpdateCalls['cancelDownload']>(() => Promise.resolve()),
    retry: vi.fn<AppUpdateCalls['retry']>(() => Promise.resolve()),
    skip: vi.fn<AppUpdateCalls['skip']>(() => Promise.resolve()),
    dismiss: vi.fn<AppUpdateCalls['dismiss']>(() => Promise.resolve()),
  };
  const desktop = {
    install: vi.fn<AppUpdateDesktopActions['install']>(() => Promise.resolve(undefined)),
    swapBack: vi.fn<AppUpdateDesktopActions['swapBack']>(() =>
      Promise.resolve({ reason: '没有上一个版本' }),
    ),
    revealApp: vi.fn<AppUpdateDesktopActions['revealApp']>(),
    openReleasesPage: vi.fn<AppUpdateDesktopActions['openReleasesPage']>(),
  };
  const entry: AppUpdateEntry = {
    service,
    actions: options.hasDesktop ? desktop : undefined,
    onOpenRequest: undefined,
  };
  return { entry, service, desktop, listeners };
}

// 软件更新门面挂在内核上，`isByHand` 是此刻在不在亲手点的那一下里
function updateFacadeAs(
  caller: ShellCaller,
  entry: AppUpdateEntry | undefined,
  isByHand: () => boolean = () => true,
) {
  const shell = new ShellServices(new RootContext(), { isUserGesture: isByHand });
  shell.provide(clientAppUpdateContract, appUpdateFacadeOf(entry));
  return shell.facade(clientAppUpdateContract, () => caller);
}

const SIDEBAR = callerOf('openatelier.sidebar', 'system');

describe('软件更新门面 openatelier.shell/client-app-update（需求 0291）', () => {
  test('状态、订阅、检查和下载这些都转给入口里的那一份服务', async () => {
    const { entry, service, listeners } = updateEntryOf({ hasDesktop: true });
    const update = updateFacadeAs(SIDEBAR, entry);
    expect(update.view()).toBe(VIEW_WITH_RELEASE);
    const listener = vi.fn<() => void>();
    const stop = update.subscribe(listener);
    listeners.forEach((each) => each());
    expect(listener).toHaveBeenCalledTimes(1);
    stop();
    expect(listeners.size).toBe(0);
    await update.check(true);
    await update.download();
    await update.cancelDownload();
    await update.retry();
    await update.skip('1.0.1-beta');
    await update.dismiss();
    expect(service.check).toHaveBeenCalledWith(true);
    expect(service.skip).toHaveBeenCalledWith('1.0.1-beta');
    for (const method of [
      service.download,
      service.cancelDownload,
      service.retry,
      service.dismiss,
    ]) {
      expect(method).toHaveBeenCalledTimes(1);
    }
  });

  test('Mac 客户端里：装、退回、在访达中显示、打开下载页转给桌面桥，装不了的原因照原话回', async () => {
    const { entry, desktop } = updateEntryOf({ hasDesktop: true });
    const update = updateFacadeAs(SIDEBAR, entry);
    expect(update.canInstall()).toBe(true);
    await expect(update.install('1.0.1-beta')).resolves.toBeUndefined();
    await expect(update.swapBack()).resolves.toEqual({ reason: '没有上一个版本' });
    update.revealApp();
    update.openReleasesPage();
    expect(desktop.install).toHaveBeenCalledWith('1.0.1-beta');
    expect(desktop.revealApp).toHaveBeenCalledTimes(1);
    expect(desktop.openReleasesPage).toHaveBeenCalledTimes(1);
  });

  test('不是亲手点的那一下：下载、装、退回都拒（PERMISSION_DENIED），入口一下都没被调；内核自己调也一样', () => {
    const { entry, service, desktop } = updateEntryOf({ hasDesktop: true });
    for (const caller of [SIDEBAR, undefined]) {
      const update = updateFacadeAs(caller, entry, () => false);
      expect(() => update.download()).toThrow(
        expect.objectContaining({ code: 'PERMISSION_DENIED' }),
      );
      expect(() => update.install('1.0.1-beta')).toThrow(
        expect.objectContaining({ code: 'PERMISSION_DENIED' }),
      );
      expect(() => update.swapBack()).toThrow(
        expect.objectContaining({ code: 'PERMISSION_DENIED' }),
      );
      // 只换软件的两样要亲手点；看状态、查、在访达中显示照常
      expect(update.view()).toBe(VIEW_WITH_RELEASE);
      update.revealApp();
    }
    expect(service.download).not.toHaveBeenCalled();
    expect(desktop.install).not.toHaveBeenCalled();
    expect(desktop.swapBack).not.toHaveBeenCalled();
    expect(desktop.revealApp).toHaveBeenCalledTimes(2);
  });

  test('浏览器页面（没有桌面桥）：装不了，装、退回回失败的 Promise（UNAVAILABLE），在访达中显示、打开下载页同步抛', async () => {
    const { entry } = updateEntryOf({ hasDesktop: false });
    const update = updateFacadeAs(SIDEBAR, entry);
    expect(update.canInstall()).toBe(false);
    expect(update.view()).toBe(VIEW_WITH_RELEASE);
    await expect(update.install('1.0.1-beta')).rejects.toMatchObject({ code: 'UNAVAILABLE' });
    await expect(update.swapBack()).rejects.toMatchObject({ code: 'UNAVAILABLE' });
    expect(() => update.revealApp()).toThrow(expect.objectContaining({ code: 'UNAVAILABLE' }));
    expect(() => update.openReleasesPage()).toThrow(
      expect.objectContaining({ code: 'UNAVAILABLE' }),
    );
  });

  test('没有入口（只测外壳、没有本机 host）：当没连上，订阅不报错，发操作回失败的 Promise（UNAVAILABLE）', async () => {
    const update = updateFacadeAs(SIDEBAR, undefined);
    expect(update.view()).toBe(APP_UPDATE_NOT_CONNECTED);
    expect(update.canInstall()).toBe(false);
    expect(() => update.subscribe(() => undefined)()).not.toThrow();
    await expect(update.check(true)).rejects.toMatchObject({ code: 'UNAVAILABLE' });
    await expect(update.download()).rejects.toMatchObject({ code: 'UNAVAILABLE' });
  });

  test('只给系统插件：官方插件调被拒', () => {
    const { entry } = updateEntryOf({ hasDesktop: true });
    const update = updateFacadeAs(callerOf('alice.notes', 'official'), entry);
    expect(() => update.view()).toThrow(expect.objectContaining({ code: 'PERMISSION_DENIED' }));
  });
});
