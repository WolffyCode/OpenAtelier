import {
  defineCardType,
  defineComponent,
  defineModel,
  defineOverlay,
  SHELL_SHORTCUTS,
  z,
  type Context,
} from '@openatelier/sdk';
import { Context as RootContext } from 'cordis';
import { describe, expect, test, vi } from 'vitest';
import { OverlayRegistryService } from '../overlays/overlay-service.ts';
import { PluginTable } from '../plugins/plugin-table.ts';
import { CardTypeRegistryService } from '../registries/card-type-registry.ts';
import { ComponentRegistryService } from '../registries/component-registry.ts';
import { ShortcutCatalogService } from './shortcut-catalog.ts';

function modelOf(type: string) {
  return defineModel({
    type,
    params: z.object({}),
    commands: {},
    create(_ctx: Context, _params: Record<string, never>) {
      return { state: {}, commands: {} };
    },
  });
}
const VIEW = { web: { platform: 'web' } } as const;
const TAB = { title: () => '标题', icon: () => 'square', isDirty: () => false };
const SEARCH = { id: 'search', title: '搜索', keys: ['Mod+F'] };

function component(type: string, options: { name?: string; hasShortcuts?: boolean } = {}) {
  return defineComponent({
    model: modelOf(type),
    views: VIEW,
    tab: TAB,
    ...(options.name === undefined ? {} : { name: options.name }),
    shortcuts: options.hasShortcuts === false ? [] : [SEARCH],
  });
}

function setUp() {
  const root = new RootContext();
  const pluginTable = new PluginTable();
  const components = new ComponentRegistryService(root, pluginTable);
  const cardTypes = new CardTypeRegistryService(root, pluginTable);
  const overlays = new OverlayRegistryService(root, pluginTable);
  const catalog = new ShortcutCatalogService(root, {
    components,
    cardTypes,
    overlays,
    pluginTable,
  });
  return { root, components, cardTypes, overlays, catalog };
}

describe('快捷键清单（需求 0048）', () => {
  test('外壳排第一，照它声明的先后、用它的显示名、完整 id 和它声明的层', () => {
    const [shell, ...rest] = setUp().catalog.list();
    expect(rest).toEqual([]);
    expect(shell).toMatchObject({ owner: 'shell', source: 'shell' });
    expect(shell?.shortcuts.map((shortcut) => shortcut.id)).toEqual(
      Object.keys(SHELL_SHORTCUTS).map((name) => `shell:${name}`),
    );
    expect(shell?.shortcuts[0]).toEqual({
      id: 'shell:openSettings',
      title: SHELL_SHORTCUTS.openSettings.title,
      keys: ['Meta+,'],
      layer: 'global',
    });
    expect(shell?.shortcuts.find(({ id }) => id === 'shell:closeTab')?.layer).toBe('card');
  });

  test('组件和弹层按 id 排，组件的在内容层、弹层的在弹层层；没声明快捷键的不列', () => {
    const { catalog, components, overlays } = setUp();
    // 登记的先后跟 id 的顺序反着，看得出是按 id 排的
    components.register(component('openatelier.chat/chat', { name: 'agent对话框' }));
    components.register(component('openatelier.agent-tree/tree', { name: 'agent对话树' }));
    components.register(component('openatelier.chat/plain', { hasShortcuts: false }));
    overlays.register(
      defineOverlay({
        model: modelOf('openatelier.file-picker/picker'),
        name: '文件选择器',
        result: z.null(),
        views: VIEW,
        title: () => '选一个文件',
        shortcuts: [SEARCH],
      }),
    );
    expect(catalog.list().slice(1)).toEqual([
      {
        owner: 'openatelier.agent-tree/tree',
        title: 'agent对话树',
        source: 'component',
        shortcuts: [
          {
            id: 'openatelier.agent-tree/tree:search',
            title: '搜索',
            keys: ['Mod+F'],
            layer: 'content',
          },
        ],
      },
      {
        owner: 'openatelier.chat/chat',
        title: 'agent对话框',
        source: 'component',
        shortcuts: [
          {
            id: 'openatelier.chat/chat:search',
            title: '搜索',
            keys: ['Mod+F'],
            layer: 'content',
          },
        ],
      },
      {
        owner: 'openatelier.file-picker/picker',
        title: '文件选择器',
        source: 'overlay',
        shortcuts: [
          {
            id: 'openatelier.file-picker/picker:search',
            title: '搜索',
            keys: ['Mod+F'],
            layer: 'popup',
          },
        ],
      },
    ]);
  });

  test('组件没起名字：用指向它的卡片类型的名字，也没有就用 id', () => {
    const { catalog, components, cardTypes } = setUp();
    components.register(component('alice.req-board/kanban'));
    components.register(component('alice.req-board/loose'));
    cardTypes.register(
      defineCardType({
        id: 'alice.req-board/kanban',
        title: '看板',
        icon: 'calculator',
        color: 'blue',
        defaultSize: { w: 6, h: 4 },
        component: 'alice.req-board/kanban',
      }),
    );
    const titles = catalog.list().map((group) => group.title);
    expect(titles.slice(1)).toEqual(['看板', 'alice.req-board/loose']);
  });

  test('装上、卸掉组件和弹层、补上卡片类型都通知订阅者；没变时两次拿到同一个数组', async () => {
    const { catalog, components } = setUp();
    const listener = vi.fn<() => void>();
    const unsubscribe = catalog.subscribe(listener);
    const unregister = components.register(component('openatelier.agent-tree/tree'));
    expect(listener).toHaveBeenCalledTimes(1);
    expect(catalog.list()).toBe(catalog.list());
    expect(catalog.list()).toHaveLength(2);
    await unregister();
    expect(listener).toHaveBeenCalledTimes(2);
    expect(catalog.list()).toHaveLength(1);
    unsubscribe();
    components.register(component('openatelier.chat/chat'));
    expect(listener).toHaveBeenCalledTimes(2);
  });
});

const QUICK_OPEN = {
  id: 'openatelier.files/quick-open',
  title: '快速打开文件',
  keys: ['Meta+P'],
  run: () => undefined,
};

describe('插件登记的全局快捷键（需求 0089）', () => {
  test('登记了就列在外壳那一组最后，完整 id 是 shell:<id>；撤掉就不列；前后都通知订阅者', async () => {
    const { catalog } = setUp();
    const listener = vi.fn<() => void>();
    catalog.subscribe(listener);
    const unregister = catalog.register(QUICK_OPEN);
    expect(listener).toHaveBeenCalledTimes(1);
    const [shell] = catalog.list();
    expect(shell?.shortcuts.at(-1)).toEqual({
      id: 'shell:openatelier.files/quick-open',
      title: '快速打开文件',
      keys: ['Meta+P'],
      layer: 'global',
    });
    expect(shell?.shortcuts).toHaveLength(Object.keys(SHELL_SHORTCUTS).length + 1);
    await unregister();
    expect(listener).toHaveBeenCalledTimes(2);
    expect(catalog.list()[0]?.shortcuts).toHaveLength(Object.keys(SHELL_SHORTCUTS).length);
  });

  test('插件在 apply 里经 ctx.shortcuts 登记：插件卸掉时自动撤掉', async () => {
    const { catalog, root } = setUp();
    const installed = await new Promise<{ dispose: () => Promise<void> }>((resolve) => {
      const fiber = root.plugin({
        name: 'openatelier.files',
        inject: ['shortcuts'],
        apply(ctx: Context) {
          ctx.shortcuts.register(QUICK_OPEN);
          resolve({ dispose: () => fiber.dispose() });
        },
      });
    });
    expect(catalog.globalShortcuts().map((shortcut) => shortcut.id)).toEqual([
      'shell:openatelier.files/quick-open',
    ]);
    await installed.dispose();
    expect(catalog.globalShortcuts()).toEqual([]);
  });

  test('按键分发拿到的：完整 id、默认键和登记时给的 run', () => {
    const { catalog } = setUp();
    const run = vi.fn<() => void>();
    catalog.register({ ...QUICK_OPEN, run });
    const [global] = catalog.globalShortcuts();
    expect(global).toMatchObject({ id: 'shell:openatelier.files/quick-open', keys: ['Meta+P'] });
    global?.run();
    expect(run).toHaveBeenCalledTimes(1);
  });

  test('run 抛错、返回的 Promise 失败：只记日志，不往按键分发里抛', async () => {
    const { catalog } = setUp();
    catalog.register({
      ...QUICK_OPEN,
      run: () => {
        throw new Error('坏了');
      },
    });
    catalog.register({
      ...QUICK_OPEN,
      id: 'openatelier.files/later',
      keys: ['Meta+Shift+P'],
      run: () => Promise.reject(new Error('也坏了')),
    });
    const [throwing, rejecting] = catalog.globalShortcuts();
    expect(() => throwing?.run()).not.toThrow();
    expect(() => rejecting?.run()).not.toThrow();
    await Promise.resolve();
  });

  test('id 不是类型 id 的写法、登记过了、键写法不对、默认键跟外壳或别人的全局键撞了，都登记不上', () => {
    const { catalog } = setUp();
    catalog.register(QUICK_OPEN);
    expect(() => catalog.register({ ...QUICK_OPEN, id: 'quickOpen' })).toThrow(/quickOpen/u);
    expect(() => catalog.register(QUICK_OPEN)).toThrow(/已经登记过了/u);
    expect(() =>
      catalog.register({ ...QUICK_OPEN, id: 'openatelier.files/broken', keys: ['Meta+Nope'] }),
    ).toThrow(/写得不对/u);
    expect(() =>
      catalog.register({ ...QUICK_OPEN, id: 'openatelier.files/insert', keys: ['Mod+D'] }),
    ).toThrow(/Meta\+D/u);
    expect(() =>
      catalog.register({ ...QUICK_OPEN, id: 'openatelier.chat/quick', keys: ['Meta+P'] }),
    ).toThrow(/快速打开文件/u);
    expect(catalog.globalShortcuts()).toHaveLength(1);
  });
});
