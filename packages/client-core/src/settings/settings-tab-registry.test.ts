import type { Context } from '@openatelier/sdk';
import { Context as RootContext } from 'cordis';
import { describe, expect, test, vi } from 'vitest';
import { SettingsTabRegistryService } from './settings-tab-registry.ts';
import { settingsTab } from './testing.ts';

function install(root: RootContext, name: string, tabIds: readonly string[]) {
  return new Promise<() => Promise<void>>((resolve, reject) => {
    const fiber = root.plugin({
      name,
      inject: ['settingsTabs'],
      apply(ctx: Context) {
        try {
          tabIds.forEach((id) => ctx.settingsTabs.register(settingsTab(id)));
          resolve(() => fiber.dispose());
        } catch (error) {
          reject(error instanceof Error ? error : new Error(String(error)));
        }
      },
    });
  });
}

function setUp() {
  const root = new RootContext();
  return { root, tabs: new SettingsTabRegistryService(root) };
}

describe('设置页签的登记表（需求 0048）', () => {
  test('设置插件登记的归系统、按登记先后排；别的归组件、按 id 排，页签 id 写成系统的样子也没用', async () => {
    const { root, tabs } = setUp();
    await install(root, 'carol.regex', ['carol.regex/tab', 'openatelier.settings/fake']);
    await install(root, 'openatelier.settings', [
      'openatelier.settings/general',
      'openatelier.settings/appearance',
    ]);
    await install(root, 'alice.board', ['alice.board/tab']);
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

  test('没有系统页签时第一个是组件的；一个都没有时是 undefined', async () => {
    const { root, tabs } = setUp();
    expect(tabs.first()).toBeUndefined();
    await install(root, 'carol.regex', ['carol.regex/tab']);
    expect(tabs.first()?.id).toBe('carol.regex/tab');
  });

  test('没变时两次拿到同一个数组；登记、卸掉插件时通知订阅者', async () => {
    const { root, tabs } = setUp();
    const listener = vi.fn<() => void>();
    const unsubscribe = tabs.subscribe(listener);
    const unload = await install(root, 'carol.regex', ['carol.regex/tab']);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(tabs.list('component')).toBe(tabs.list('component'));
    expect(tabs.get('carol.regex/tab')?.id).toBe('carol.regex/tab');
    await unload();
    expect(listener).toHaveBeenCalledTimes(2);
    expect(tabs.list('component')).toEqual([]);
    expect(tabs.get('carol.regex/tab')).toBeUndefined();
    unsubscribe();
    await install(root, 'alice.board', ['alice.board/tab']);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  test('同一个 id 登记两次报错', async () => {
    const { root } = setUp();
    await expect(
      install(root, 'carol.regex', ['carol.regex/tab', 'carol.regex/tab']),
    ).rejects.toThrow('设置页签 carol.regex/tab 已经登记过了');
  });
});
