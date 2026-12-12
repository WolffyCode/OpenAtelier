import { describe, expect, test, vi } from 'vitest';
import { SettingsTabRegistry, type SettingsTabBadge } from './settings-tab-registry.ts';
import { settingsTab } from './testing.ts';

function setUp() {
  const errors: string[] = [];
  const tabs = new SettingsTabRegistry((message) => errors.push(message));
  return { tabs, errors };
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

describe('设置页签的登记表（需求 0048、0269）', () => {
  test('按登记时给的顺序排，跟登记先后无关', () => {
    const { tabs } = setUp();
    tabs.register({ definition: settingsTab('openatelier.settings/plugins-tab'), order: 40 });
    tabs.register({ definition: settingsTab('openatelier.settings/general-tab'), order: 10 });
    tabs.register({ definition: settingsTab('openatelier.settings/keys-tab'), order: 30 });
    expect(tabs.list().map((tab) => tab.id)).toEqual([
      'openatelier.settings/general-tab',
      'openatelier.settings/keys-tab',
      'openatelier.settings/plugins-tab',
    ]);
    expect(tabs.first()?.id).toBe('openatelier.settings/general-tab');
    expect(tabs.get('openatelier.settings/keys-tab')?.id).toBe('openatelier.settings/keys-tab');
  });

  test('撤掉登记就没了，再撤一次不碰后来同 id 登记的那份；同一个 id 登记两次报错', () => {
    const { tabs } = setUp();
    const listener = vi.fn<() => void>();
    tabs.subscribe(listener);
    const unregister = tabs.register({
      definition: settingsTab('openatelier.settings/a'),
      order: 1,
    });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(() =>
      tabs.register({ definition: settingsTab('openatelier.settings/a'), order: 2 }),
    ).toThrow('设置页签 openatelier.settings/a 已经登记过了');
    unregister();
    expect(listener).toHaveBeenCalledTimes(2);
    expect(tabs.list()).toEqual([]);
    expect(tabs.get('openatelier.settings/a')).toBeUndefined();
    tabs.register({ definition: settingsTab('openatelier.settings/a'), order: 3 });
    unregister();
    expect(tabs.list().map((tab) => tab.id)).toEqual(['openatelier.settings/a']);
  });

  test('角标：从信号源现取，信号变了通知；合起来有红点是 alert、只有数字是 count（需求 0235）', () => {
    const { tabs } = setUp();
    const updates = badgeSource({ kind: 'count', count: 3 });
    const health = badgeSource(null);
    const listener = vi.fn<() => void>();
    tabs.subscribeBadges(listener);
    expect(tabs.systemBadge()).toBeNull();
    tabs.register({ definition: settingsTab('openatelier.settings/plain'), order: 1 });
    const unregisterUpdates = tabs.register({
      definition: settingsTab('openatelier.settings/updates'),
      order: 2,
      badge: updates,
    });
    tabs.register({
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
    const { tabs, errors } = setUp();
    tabs.register({
      definition: settingsTab('openatelier.settings/broken'),
      order: 1,
      badge: {
        get: () => {
          throw new Error('信号源坏了');
        },
        subscribe: () => () => undefined,
      },
    });
    tabs.register({
      definition: settingsTab('openatelier.settings/fine'),
      order: 2,
      badge: badgeSource({ kind: 'count', count: 1 }),
    });
    expect(tabs.badgeOf('openatelier.settings/broken')).toBeNull();
    expect(tabs.systemBadge()).toBe('count');
    expect(tabs.systemBadge()).toBe('count');
    // 界面每次重画都读，一直出错也只记一条
    expect(errors).toEqual(['设置页签 openatelier.settings/broken 的角标读不出来']);
  });

  test('一个都没登记时第一个是 undefined', () => {
    expect(setUp().tabs.first()).toBeUndefined();
  });

  test('没变时两次拿到同一个数组；登记、撤掉时通知订阅者，退订以后不再通知', () => {
    const { tabs } = setUp();
    const listener = vi.fn<() => void>();
    const unsubscribe = tabs.subscribe(listener);
    const unregister = tabs.register({
      definition: settingsTab('openatelier.settings/a'),
      order: 1,
    });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(tabs.list()).toBe(tabs.list());
    unregister();
    expect(listener).toHaveBeenCalledTimes(2);
    unsubscribe();
    tabs.register({ definition: settingsTab('openatelier.settings/b'), order: 2 });
    expect(listener).toHaveBeenCalledTimes(2);
  });
});
