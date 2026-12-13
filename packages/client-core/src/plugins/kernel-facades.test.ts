// 内核页面侧门面的实现（需求 0283、0284、0270）：服务不在时怎么答；配置门面按调用方核权限。插件表、外观在服务在时的行为由设置「界面插件」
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
  clientConfigContract,
  generalConfig,
  pageContractOf,
  PLUGIN_MARKET_NOT_CONNECTED,
  pluginMarketContract,
  type ConfigStore,
  type HostConnectionInfo,
  type HostConnectionState,
  type ScopedConfigStore,
} from '@openatelier/sdk';
import { z } from 'zod';
import { Context as RootContext } from 'cordis';
import { describe, expect, test, vi } from 'vitest';
import { lightTheme } from '../appearance/themes/light.ts';
import { ThemeRegistryService } from '../registries/theme-registry.ts';
import { TEST_HOST_ID } from '../hosts/testing.ts';
import {
  appearanceFacadeOf,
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
    const facade = hostsFacadeOf(() => ({
      local: () => local,
      get: (hostId) => (hostId === local.hostId ? local : undefined),
      subscribe: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    }));
    const listener = vi.fn<() => void>();
    const stop = facade.subscribe(listener);
    expect(facade.localId()).toBe(TEST_HOST_ID);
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

  test('没有主机连接服务（只测外壳）：当一台都没连过，订阅不报错', () => {
    const facade = hostsFacadeOf(() => undefined);
    expect(facade.localId()).toBeNull();
    expect(facade.state(TEST_HOST_ID)).toBeUndefined();
    expect(() => facade.subscribe(() => undefined)()).not.toThrow();
  });
});
