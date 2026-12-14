import type { PluginKind, SettingsContribution } from '@openatelier/sdk';
import { describe, expect, test, vi } from 'vitest';
import { SettingsRegistry } from './settings-registry.ts';
import { ownPage, startTestSettings } from './testing.ts';

const GENERAL = 'openatelier.settings/general';
const SHORTCUTS = 'openatelier.settings/shortcuts';

function contribution(
  id: string,
  place: SettingsContribution['place'],
  extra: Partial<SettingsContribution> = {},
): SettingsContribution {
  return { id, place, title: id, content: id, ...extra };
}

function setUp() {
  const settings = startTestSettings();
  settings.registry.register(ownPage(GENERAL, { order: 10 }));
  settings.registry.register(ownPage(SHORTCUTS, { order: 30 }));
  return settings;
}

function plugin(pluginId: string, kind: PluginKind, tabs: readonly SettingsContribution[]) {
  return { pluginId, kind, name: pluginId, tabs };
}

describe('设置的登记表（需求 0270）', () => {
  test('插件清单里的三种位置都收：组件组、主机组开页，自己的页下挂子页、插节；按 order 排、没写的在后', () => {
    const { registry, source } = setUp();
    source.set([
      plugin('tester.notes', 'personal', [
        contribution('tester.notes/page', { kind: 'page', group: 'components' }),
        contribution('tester.notes/host', { kind: 'page', group: 'host' }),
        contribution('tester.notes/sub', { kind: 'subpage', parent: 'tester.notes/page' }),
        contribution('tester.notes/late', { kind: 'section', page: 'tester.notes/page' }),
        contribution(
          'tester.notes/early',
          { kind: 'section', page: 'tester.notes/page' },
          { order: 1 },
        ),
      ]),
    ]);
    expect(registry.pages('components').map(({ id }) => id)).toEqual(['tester.notes/page']);
    expect(registry.pages('host').map(({ id }) => id)).toEqual(['tester.notes/host']);
    expect(registry.subpages('tester.notes/page').map(({ id }) => id)).toEqual([
      'tester.notes/sub',
    ]);
    expect(registry.sections('tester.notes/page').map(({ id }) => id)).toEqual([
      'tester.notes/early',
      'tester.notes/late',
    ]);
    expect(registry.groupOf('tester.notes/sub')).toBe('components');
    expect(registry.followsOf('tester.notes/sub')).toBe('device');
    expect(registry.followsOf('tester.notes/host')).toBe('host');
  });

  test('子页列不列在左栏由页定（需求 0301）：清单、设置自己的页写了 hasSubpagesInNav 才算；子页写了不算', () => {
    const { registry, source } = setUp();
    source.set([
      plugin('tester.notes', 'personal', [
        contribution(
          'tester.notes/page',
          { kind: 'page', group: 'components' },
          { hasSubpagesInNav: true },
        ),
        contribution('tester.notes/plain', { kind: 'page', group: 'components' }),
      ]),
    ]);
    registry.register(ownPage('openatelier.settings/own', { hasSubpagesInNav: true }));
    registry.register({
      id: 'openatelier.settings/own-sub',
      place: { kind: 'subpage', parent: 'openatelier.settings/own' },
      title: '子页',
      hasSubpagesInNav: true,
    });
    expect(registry.get('tester.notes/page')?.hasSubpagesInNav).toBe(true);
    expect(registry.get('tester.notes/plain')?.hasSubpagesInNav).toBe(false);
    expect(registry.get('openatelier.settings/own')?.hasSubpagesInNav).toBe(true);
    expect(registry.get('openatelier.settings/own-sub')?.hasSubpagesInNav).toBe(false);
    expect(registry.get(GENERAL)?.hasSubpagesInNav).toBe(false);
  });

  test('注册时再核一次：第三方往系统组插一节、在系统组开页被拒，记一条错误（同一条只记一次）', () => {
    const { registry, source, errors } = setUp();
    const tabs = [
      contribution('tester.notes/section', { kind: 'section', page: GENERAL }),
      contribution('tester.notes/page', { kind: 'page', group: 'system' }),
    ];
    source.set([plugin('tester.notes', 'personal', tabs)]);
    source.set([plugin('tester.notes', 'personal', [...tabs])]);
    source.set([plugin('tester.notes', 'personal', tabs), plugin('tester.other', 'official', [])]);
    expect(registry.sections(GENERAL)).toEqual([]);
    expect(registry.pages('system').map(({ id }) => id)).toEqual([GENERAL, SHORTCUTS]);
    expect(errors.filter((message) => message.includes('tester.notes/section'))).toHaveLength(1);
    expect(errors.filter((message) => message.includes('tester.notes/page'))).toHaveLength(1);
  });

  test('系统插件挂到设置开放的页收；挂到没开放的、不存在的页拒', () => {
    const { registry, source, errors } = setUp();
    source.set([
      plugin('openatelier.canvas', 'system', [
        contribution('openatelier.canvas/open-display', { kind: 'section', page: GENERAL }),
        contribution('openatelier.canvas/keys', { kind: 'section', page: SHORTCUTS }),
        contribution('openatelier.canvas/nowhere', {
          kind: 'subpage',
          parent: 'openatelier.sidebar/page',
        }),
      ]),
    ]);
    expect(registry.sections(GENERAL).map(({ id }) => id)).toEqual([
      'openatelier.canvas/open-display',
    ]);
    expect(registry.sections(SHORTCUTS)).toEqual([]);
    expect(registry.get('openatelier.canvas/nowhere')).toBeUndefined();
    expect(errors.join('\n')).toContain('不是设置开放给别人挂的页');
  });

  test('父页不在表里的子页、节不出；插件撤掉时它的条目一起撤，变了通知', () => {
    const { registry, source } = setUp();
    const listener = vi.fn<() => void>();
    registry.subscribe(listener);
    expect(registry.get('tester.notes/page')).toBeUndefined();
    source.set([
      plugin('tester.notes', 'personal', [
        contribution('tester.notes/page', { kind: 'page', group: 'system' }),
        contribution('tester.notes/sub', { kind: 'subpage', parent: 'tester.notes/page' }),
      ]),
    ]);
    expect(registry.get('tester.notes/sub')).toBeUndefined();
    source.set([
      plugin('tester.notes', 'personal', [
        contribution('tester.notes/page', { kind: 'page', group: 'components' }),
        contribution('tester.notes/sub', { kind: 'subpage', parent: 'tester.notes/page' }),
      ]),
    ]);
    expect(registry.get('tester.notes/sub')).toBeDefined();
    source.set([]);
    expect(registry.get('tester.notes/page')).toBeUndefined();
    expect(listener).toHaveBeenCalledTimes(3);
  });

  test('清单没变（市场别的东西变了）不通知', () => {
    const { registry, source } = setUp();
    const listener = vi.fn<() => void>();
    registry.subscribe(listener);
    registry.all();
    source.set([]);
    expect(listener).not.toHaveBeenCalled();
  });

  test('建登记表、登记自己的页都不读插件表门面（打包时替身门面读不出），第一次读登记表时才读、不通知', () => {
    const notes = plugin('tester.notes', 'personal', [
      contribution('tester.notes/page', { kind: 'page', group: 'components' }),
    ]);
    const settingsTabs = vi.fn<() => (typeof notes)[]>(() => [notes]);
    const registry = new SettingsRegistry({
      owner: { id: 'openatelier.settings', name: '设置' },
      source: { settingsTabs, subscribe: () => () => undefined },
      logError: () => undefined,
    });
    registry.register(ownPage(GENERAL));
    const listener = vi.fn<() => void>();
    registry.subscribe(listener);
    expect(settingsTabs).not.toHaveBeenCalled();
    expect(registry.pages('components').map(({ id }) => id)).toEqual(['tester.notes/page']);
    expect(registry.get(GENERAL)).toBeDefined();
    expect(listener).not.toHaveBeenCalled();
  });

  test('插件的搜索项静态读清单：点了开到它那一页，提示带上是哪一项', () => {
    const { registry, source } = setUp();
    source.set([
      plugin('tester.notes', 'personal', [
        contribution(
          'tester.notes/page',
          { kind: 'page', group: 'components' },
          { search: [{ id: 'font', title: '字号', keywords: ['大小'] }] },
        ),
      ]),
    ]);
    expect(registry.get('tester.notes/page')?.search()).toEqual([
      { title: '字号', keywords: ['大小'], path: [], hints: { search: 'font' } },
    ]);
  });

  test('角标：读出错当没有、只记一次；合起来有红点是 alert', () => {
    const { registry, errors } = startTestSettings();
    registry.register(
      ownPage('openatelier.settings/a', {
        badge: { get: () => ({ kind: 'count', count: 2 }), subscribe: () => () => undefined },
      }),
    );
    expect(registry.systemBadge()).toBe('count');
    registry.register(
      ownPage('openatelier.settings/b', {
        badge: {
          get: () => {
            throw new Error('坏了');
          },
          subscribe: () => () => undefined,
        },
      }),
    );
    expect(registry.badgeOf('openatelier.settings/b')).toBeNull();
    expect(registry.badgeOf('openatelier.settings/b')).toBeNull();
    expect(errors.filter((message) => message.includes('角标'))).toHaveLength(1);
    registry.register(
      ownPage('openatelier.settings/c', {
        badge: { get: () => ({ kind: 'alert' }), subscribe: () => () => undefined },
      }),
    );
    expect(registry.systemBadge()).toBe('alert');
  });

  test('角标的信号源有人订角标时才订（打包时没人订，不碰门面）；后登记的跟着订，最后一个退订时都退掉（需求 0300）', () => {
    const { registry } = startTestSettings();
    const stops: string[] = [];
    const sourceOf = (id: string) => ({
      get: () => null,
      subscribe: vi.fn<(listener: () => void) => () => void>(() => () => void stops.push(id)),
    });
    const first = sourceOf('a');
    const second = sourceOf('b');
    registry.register(ownPage('openatelier.settings/a', { badge: first }));
    expect(first.subscribe).not.toHaveBeenCalled();
    const stopOne = registry.subscribeBadges(() => undefined);
    const stopTwo = registry.subscribeBadges(() => undefined);
    expect(first.subscribe).toHaveBeenCalledTimes(1);
    registry.register(ownPage('openatelier.settings/b', { badge: second }));
    expect(second.subscribe).toHaveBeenCalledTimes(1);
    stopOne();
    stopOne();
    expect(stops).toEqual([]);
    stopTwo();
    expect(stops.toSorted()).toEqual(['a', 'b']);
  });

  test('设置自己的同一个 id 登记两次抛；撤掉后能再登记', () => {
    const { registry } = startTestSettings();
    const unregister = registry.register(ownPage(GENERAL));
    expect(() => registry.register(ownPage(GENERAL))).toThrow('已经登记过了');
    unregister();
    expect(registry.get(GENERAL)).toBeUndefined();
    registry.register(ownPage(GENERAL));
    expect(registry.get(GENERAL)).toBeDefined();
  });
});
