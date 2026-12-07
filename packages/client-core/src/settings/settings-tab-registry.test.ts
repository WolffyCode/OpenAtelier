import type { Context, PluginRole } from '@openatelier/sdk';
import { describe, expect, test, vi } from 'vitest';
import { createTestPlugins } from '../plugins/testing.ts';
import { SettingsTabRegistryService } from './settings-tab-registry.ts';
import { settingsTab } from './testing.ts';

function setUp() {
  const { root, roster, plugins, install } = createTestPlugins();
  const tabs = new SettingsTabRegistryService(root, roster);
  const installTabs = (id: string, tabIds: readonly string[], role?: PluginRole) =>
    install({
      id,
      ...(role === undefined ? {} : { role }),
      inject: ['settingsTabs'],
      apply: (ctx: Context) =>
        tabIds.forEach((tabId) => ctx.settingsTabs.register(settingsTab(tabId))),
    });
  return { root, tabs, plugins, installTabs };
}

describe('设置页签的登记表（需求 0048）', () => {
  test('system 角色的插件登记的归系统、按登记先后排；别的归组件、按 id 排，页签 id 写成系统的样子也没用', async () => {
    const { tabs, installTabs } = setUp();
    await installTabs('carol.regex', ['carol.regex/tab', 'openatelier.settings/fake']);
    await installTabs(
      'openatelier.settings',
      ['openatelier.settings/general', 'openatelier.settings/appearance'],
      'system',
    );
    await installTabs('alice.board', ['alice.board/tab']);
    expect(tabs.list('system').map((tab) => tab.id)).toEqual([
      'openatelier.settings/general',
      'openatelier.settings/appearance',
    ]);
    expect(tabs.list('component').map((tab) => tab.id)).toEqual([
      'alice.board/tab',
      'carol.regex/tab',
      'openatelier.settings/fake',
    ]);
    expect(tabs.first()?.id).toBe('openatelier.settings/general');
  });

  test('分组看出厂清单给的角色，不看插件 id：builtin 的归组件；没经加载器、自称设置插件的也归组件（需求 0106）', async () => {
    const { root, tabs, installTabs } = setUp();
    await installTabs('openatelier.files', ['openatelier.files/settings'], 'builtin');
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
      'openatelier.files/settings',
      'openatelier.settings/sneaky',
    ]);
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

  test('同一个 id 登记两次报错：这个插件失败，原因记进诊断', async () => {
    const { plugins, installTabs } = setUp();
    await installTabs('carol.regex', ['carol.regex/tab', 'carol.regex/tab']);
    expect(plugins.list()[0]).toMatchObject({
      state: 'failed',
      diagnostics: [
        { code: 'apply-failed', params: { message: '设置页签 carol.regex/tab 已经登记过了' } },
      ],
    });
  });
});
