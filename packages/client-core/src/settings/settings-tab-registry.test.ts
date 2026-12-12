import type { PluginKind } from '@openatelier/protocol';
import type { Context } from '@openatelier/sdk';
import { describe, expect, test, vi } from 'vitest';
import { createTestPlugins } from '../plugins/testing.ts';
import { SettingsTabRegistryService, type SettingsTabBadge } from './settings-tab-registry.ts';
import { settingsTab } from './testing.ts';

function setUp() {
  const { root, pluginTable, host, install } = createTestPlugins();
  const tabs = new SettingsTabRegistryService(root, pluginTable);
  const installTabs = (id: string, tabIds: readonly string[], kind?: PluginKind) =>
    install({
      id,
      ...(kind === undefined ? {} : { kind }),
      inject: ['settingsTabs'],
      apply: (ctx: Context) =>
        tabIds.forEach((tabId) => ctx.settingsTabs.register(settingsTab(tabId))),
    });
  return { root, tabs, host, install, installTabs };
}

function badgeSource(initial: SettingsTabBadge | null) {
  let current = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => current,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set(next: SettingsTabBadge | null) {
      current = next;
      listeners.forEach((listener) => listener());
    },
  };
}

describe('设置页签的登记表（需求 0048）', () => {
  test('壳子登记的归系统、按给的顺序排，跟登记先后无关；插件登记的归组件、按 id 排（需求 0235）', async () => {
    const { tabs, installTabs } = setUp();
    await installTabs('carol.regex', ['carol.regex/tab']);
    tabs.registerSystem({ definition: settingsTab('openatelier.settings/plugins-tab'), order: 40 });
    tabs.registerSystem({ definition: settingsTab('openatelier.settings/general-tab'), order: 10 });
    tabs.registerSystem({ definition: settingsTab('openatelier.settings/keys-tab'), order: 30 });
    await installTabs('alice.board', ['alice.board/tab']);
    expect(tabs.list('system').map((tab) => tab.id)).toEqual([
      'openatelier.settings/general-tab',
      'openatelier.settings/keys-tab',
      'openatelier.settings/plugins-tab',
    ]);
    expect(tabs.list('component').map((tab) => tab.id)).toEqual([
      'alice.board/tab',
      'carol.regex/tab',
    ]);
    expect(tabs.first()?.id).toBe('openatelier.settings/general-tab');
    expect(tabs.get('openatelier.settings/keys-tab')?.id).toBe('openatelier.settings/keys-tab');
  });

  test('插件经 ctx.settingsTabs 登记的一律归组件：system 角色的、自称设置插件的都一样（需求 0235）', async () => {
    const { root, tabs, installTabs } = setUp();
    await installTabs('openatelier.engine', ['openatelier.engine/settings'], 'system');
    await new Promise<void>((resolve) => {
      root.plugin({
        name: 'openatelier.settings',
        inject: ['settingsTabs'],
        apply(ctx: Context) {
          ctx.settingsTabs.register(settingsTab('openatelier.settings/sneaky'));
          resolve();
        },
      });
    });
    expect(tabs.list('system')).toEqual([]);
    expect(tabs.list('component').map((tab) => tab.id)).toEqual([
      'openatelier.engine/settings',
      'openatelier.settings/sneaky',
    ]);
  });

  test('插件经 ctx.settingsTabs 硬调 registerSystem 被拒：这个插件失败，系统组里没有它（需求 0235）', async () => {
    const { tabs, host, install } = setUp();
    await install({
      id: 'carol.regex',
      kind: 'system',
      inject: ['settingsTabs'],
      // 插件拿到的是 sdk 的接口，没有 registerSystem；不用 TypeScript 写的插件照样能调到
      apply: (ctx: Context) => {
        const registry = ctx.settingsTabs;
        if (registry instanceof SettingsTabRegistryService) {
          registry.registerSystem({ definition: settingsTab('carol.regex/system'), order: 1 });
        }
      },
    });
    expect(tabs.list('system')).toEqual([]);
    expect(host.pageStarts()).toEqual([
      expect.objectContaining({
        outcome: {
          failed: {
            code: 'apply-failed',
            params: {
              message:
                '插件 carol.regex 不能登记系统设置页签 carol.regex/system：系统页签只由壳子登记',
            },
          },
        },
      }),
    ]);
  });

  test('系统页签撤掉登记就没了，再撤一次不碰后来同 id 登记的那份；id 跟谁撞了都报错（需求 0235）', async () => {
    const { tabs, installTabs } = setUp();
    const listener = vi.fn<() => void>();
    tabs.subscribe(listener);
    const unregister = tabs.registerSystem({
      definition: settingsTab('openatelier.settings/a'),
      order: 1,
    });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(() =>
      tabs.registerSystem({ definition: settingsTab('openatelier.settings/a'), order: 2 }),
    ).toThrow('设置页签 openatelier.settings/a 已经登记过了');
    unregister();
    expect(listener).toHaveBeenCalledTimes(2);
    expect(tabs.list('system')).toEqual([]);
    expect(tabs.get('openatelier.settings/a')).toBeUndefined();
    tabs.registerSystem({ definition: settingsTab('openatelier.settings/a'), order: 3 });
    unregister();
    expect(tabs.list('system').map((tab) => tab.id)).toEqual(['openatelier.settings/a']);
    await installTabs('carol.regex', ['carol.regex/tab']);
    expect(() =>
      tabs.registerSystem({ definition: settingsTab('carol.regex/tab'), order: 4 }),
    ).toThrow('设置页签 carol.regex/tab 已经登记过了');
  });

  test('角标：从信号源现取，信号变了通知；合起来有红点是 alert、只有数字是 count（需求 0235）', () => {
    const { tabs } = setUp();
    const updates = badgeSource({ kind: 'count', count: 3 });
    const health = badgeSource(null);
    const listener = vi.fn<() => void>();
    tabs.subscribeBadges(listener);
    expect(tabs.systemBadge()).toBeNull();
    tabs.registerSystem({ definition: settingsTab('openatelier.settings/plain'), order: 1 });
    const unregisterUpdates = tabs.registerSystem({
      definition: settingsTab('openatelier.settings/updates'),
      order: 2,
      badge: updates,
    });
    tabs.registerSystem({
      definition: settingsTab('openatelier.settings/health'),
      order: 3,
      badge: health,
    });
    expect(tabs.badgeOf('openatelier.settings/plain')).toBeNull();
    expect(tabs.badgeOf('openatelier.settings/updates')).toEqual({ kind: 'count', count: 3 });
    expect(tabs.badgeOf('openatelier.settings/nope')).toBeNull();
    expect(tabs.systemBadge()).toBe('count');
    listener.mockClear();
    health.set({ kind: 'alert' });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(tabs.systemBadge()).toBe('alert');
    health.set(null);
    updates.set({ kind: 'count', count: 1 });
    expect(tabs.badgeOf('openatelier.settings/updates')).toEqual({ kind: 'count', count: 1 });
    expect(tabs.systemBadge()).toBe('count');
    listener.mockClear();
    unregisterUpdates();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(tabs.systemBadge()).toBeNull();
    // 撤掉以后不再听它的信号
    updates.set({ kind: 'alert' });
    expect(listener).toHaveBeenCalledTimes(1);
  });

  test('信号源读的时候出错：当没有角标、同一个页签只记一条日志，别的页签照常（需求 0235）', () => {
    const { root, tabs } = setUp();
    tabs.registerSystem({
      definition: settingsTab('openatelier.settings/broken'),
      order: 1,
      badge: {
        get: () => {
          throw new Error('信号源坏了');
        },
        subscribe: () => () => undefined,
      },
    });
    tabs.registerSystem({
      definition: settingsTab('openatelier.settings/fine'),
      order: 2,
      badge: badgeSource({ kind: 'count', count: 1 }),
    });
    expect(tabs.badgeOf('openatelier.settings/broken')).toBeNull();
    expect(tabs.systemBadge()).toBe('count');
    expect(tabs.systemBadge()).toBe('count');
    const errors = root.logger.buffer
      .filter((message) => message.type === 'error')
      .map((message) => String(message.args[0]));
    // 界面每次重画都读，一直出错也只记一条
    expect(errors).toEqual(['设置页签 openatelier.settings/broken 的角标读不出来']);
  });

  test('没有系统页签时第一个是组件的；一个都没有时是 undefined', async () => {
    const { tabs, installTabs } = setUp();
    expect(tabs.first()).toBeUndefined();
    await installTabs('carol.regex', ['carol.regex/tab']);
    expect(tabs.first()?.id).toBe('carol.regex/tab');
  });

  test('没变时两次拿到同一个数组；登记、停用插件时通知订阅者', async () => {
    const { tabs, installTabs } = setUp();
    const listener = vi.fn<() => void>();
    const unsubscribe = tabs.subscribe(listener);
    const unload = await installTabs('carol.regex', ['carol.regex/tab']);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(tabs.list('component')).toBe(tabs.list('component'));
    expect(tabs.get('carol.regex/tab')?.id).toBe('carol.regex/tab');
    await unload();
    expect(listener).toHaveBeenCalledTimes(2);
    expect(tabs.list('component')).toEqual([]);
    expect(tabs.get('carol.regex/tab')).toBeUndefined();
    unsubscribe();
    await installTabs('alice.board', ['alice.board/tab']);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  test('同一个 id 登记两次报错：这个插件起不来，原因报给 host', async () => {
    const { host, installTabs } = setUp();
    await installTabs('carol.regex', ['carol.regex/tab', 'carol.regex/tab']);
    expect(host.pageStarts()).toEqual([
      expect.objectContaining({
        outcome: {
          failed: {
            code: 'apply-failed',
            params: { message: '设置页签 carol.regex/tab 已经登记过了' },
          },
        },
      }),
    ]);
  });
});
