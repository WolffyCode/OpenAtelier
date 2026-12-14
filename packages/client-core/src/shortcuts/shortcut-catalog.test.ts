import {
  defineCardType,
  defineComponent,
  defineModel,
  defineShellCommands,
  z,
  type Context,
} from '@openatelier/sdk';
import type { CommandEntry, RegistryEntry } from '@openatelier/protocol';
import { testRegistrationsOf } from '@openatelier/protocol/testing';
import { Context as RootContext } from 'cordis';
import { describe, expect, test, vi } from 'vitest';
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

// 外壳几块按主人登记的命令（需求 0264）：测试里两组，看得出按登记先后列
const KERNEL_LIKE = defineShellCommands({
  openSettings: {
    title: { 'zh-CN': '打开设置，再按一次回来', en: 'Open settings, press again to go back' },
    layer: 'global',
    keys: ['Meta+,'],
  },
});
const CANVAS_LIKE = defineShellCommands({
  newCardRight: {
    title: { 'zh-CN': '在右边插一张卡', en: 'Insert a card to the right' },
    layer: 'global',
    keys: ['Meta+D'],
  },
  closeTab: { title: { 'zh-CN': '关页签', en: 'Close tab' }, layer: 'card', keys: ['Meta+W'] },
});
const SHELL_COUNT = 3;

function setUp() {
  const root = new RootContext();
  const pluginTable = new PluginTable();
  const components = new ComponentRegistryService(root, pluginTable);
  const cardTypes = new CardTypeRegistryService(root, pluginTable);
  const catalog = new ShortcutCatalogService(root, {
    components,
    cardTypes,
    pluginTable,
  });
  catalog.registerCommands(Object.values(KERNEL_LIKE));
  catalog.registerCommands(Object.values(CANVAS_LIKE), { isCoverable: true });
  return { root, components, cardTypes, catalog, pluginTable };
}

describe('快捷键清单（需求 0048）', () => {
  test('外壳排第一，按主人登记的先后、用它的显示名、完整 id 和它声明的层', () => {
    const [shell, ...rest] = setUp().catalog.list();
    expect(rest).toEqual([]);
    expect(shell).toMatchObject({ owner: 'shell', source: 'shell' });
    expect(shell?.shortcuts.map((shortcut) => shortcut.id)).toEqual([
      'shell:openSettings',
      'shell:newCardRight',
      'shell:closeTab',
    ]);
    expect(shell?.shortcuts[0]).toEqual({
      id: 'shell:openSettings',
      title: KERNEL_LIKE.openSettings.title,
      keys: ['Meta+,'],
      layer: 'global',
    });
    expect(shell?.shortcuts.find(({ id }) => id === 'shell:closeTab')?.layer).toBe('card');
  });

  test('组件按 id 排，在内容层；没声明快捷键的不列', () => {
    const { catalog, components } = setUp();
    // 登记的先后跟 id 的顺序反着，看得出是按 id 排的
    components.register(component('openatelier.chat/chat', { name: 'agent对话框' }));
    components.register(component('openatelier.agent-tree/tree', { name: 'agent对话树' }));
    components.register(component('openatelier.chat/plain', { hasShortcuts: false }));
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
        icon: 'checks',
        color: 'blue',
        defaultSize: { w: 6, h: 4 },
        component: 'alice.req-board/kanban',
      }),
    );
    const titles = catalog.list().map((group) => group.title);
    expect(titles.slice(1)).toEqual(['看板', 'alice.req-board/loose']);
  });

  test('装上、卸掉组件、补上卡片类型都通知订阅者；没变时两次拿到同一个数组', async () => {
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
    expect(shell?.shortcuts).toHaveLength(SHELL_COUNT + 1);
    await unregister();
    expect(listener).toHaveBeenCalledTimes(2);
    expect(catalog.list()[0]?.shortcuts).toHaveLength(SHELL_COUNT);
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

describe('命令按主人登记（需求 0264）', () => {
  test('一组撤掉就从清单里消失；登记着的带着整窗面板盖着时做不做事', () => {
    const { catalog } = setUp();
    const coverable = catalog
      .registeredCommands()
      .filter(({ isCoverable }) => isCoverable)
      .map(({ name }) => name);
    expect(coverable).toEqual(['newCardRight', 'closeTab']);
    const island = defineShellCommands({
      hideOverlays: {
        title: { 'zh-CN': '藏起浮层', en: 'Hide overlays' },
        layer: 'global',
        keys: ['Meta+\\'],
      },
    });
    const withdraw = catalog.registerCommands(Object.values(island));
    expect(catalog.list()[0]?.shortcuts.at(-1)?.id).toBe('shell:hideOverlays');
    withdraw();
    expect(catalog.list()[0]?.shortcuts).toHaveLength(SHELL_COUNT);
  });

  test('列出来的条目带着登记时的 isCoverable：快捷键页按它判跟设置自己的键不算撞（0292 一审 M1）', () => {
    const shortcuts = setUp().catalog.list()[0]?.shortcuts ?? [];
    const coverableIds = shortcuts.filter(({ isCoverable }) => isCoverable).map(({ id }) => id);
    expect(coverableIds).toEqual(['shell:newCardRight', 'shell:closeTab']);
    expect(shortcuts.find(({ id }) => id === 'shell:openSettings')).not.toHaveProperty(
      'isCoverable',
    );
  });

  test('声明里写了 isCaughtByWindow 的（全屏）列出来带着它，别的不带：快捷键页按它认窗口先截的键（需求 0299）', () => {
    const { catalog } = setUp();
    const window = defineShellCommands({
      toggleFullScreen: {
        title: { 'zh-CN': '全屏', en: 'Full screen' },
        layer: 'global',
        keys: ['Meta+Enter'],
        isCaughtByWindow: true,
      },
    });
    catalog.registerCommands(Object.values(window));
    const shortcuts = catalog.list()[0]?.shortcuts ?? [];
    const caughtIds = shortcuts
      .filter(({ isCaughtByWindow }) => isCaughtByWindow)
      .map(({ id }) => id);
    expect(caughtIds).toEqual(['shell:toggleFullScreen']);
    expect(shortcuts.find(({ id }) => id === 'shell:openSettings')).not.toHaveProperty(
      'isCaughtByWindow',
    );
  });

  test('名字跟已经登记的撞了登记不上', () => {
    const { catalog } = setUp();
    expect(() => catalog.registerCommands(Object.values(CANVAS_LIKE))).toThrow(/newCardRight/u);
  });
});

// 一个只有前端部分、清单里写了命令的系统插件
function testRegistryEntry(input: { id: string; commands: CommandEntry[] }): RegistryEntry {
  return {
    id: input.id,
    version: '1.0.0',
    generation: 1,
    kind: 'system',
    origin: 'bundled',
    page: {
      parts: ['page'],
      registrations: testRegistrationsOf({ commands: input.commands }),
      activation: ['startup'],
      inject: [],
      imports: {},
    },
  };
}

function withPlugin(commands: CommandEntry[]) {
  const context = setUp();
  context.pluginTable.apply([
    { entry: testRegistryEntry({ id: 'openatelier.test-sidebar', commands }), hostId: null },
  ]);
  return context;
}

describe('插件清单里的命令静态登记（需求 0264）', () => {
  test('插件代码没跑也列得出来、键也占好；插件撤掉就没了', () => {
    const { catalog, pluginTable } = withPlugin([
      { id: 'toggle', title: '收起侧边栏', keys: ['Meta+B'] },
    ]);
    const group = catalog.list().find(({ owner }) => owner === 'openatelier.test-sidebar');
    expect(group?.shortcuts).toEqual([
      {
        id: 'openatelier.test-sidebar:toggle',
        title: '收起侧边栏',
        keys: ['Meta+B'],
        layer: 'global',
      },
    ]);
    pluginTable.apply([]);
    expect(catalog.list().map(({ owner }) => owner)).toEqual(['shell']);
  });

  test('清单写了层和 appMenu 的照写的登记，没写层的是全局（需求 0281）', () => {
    const { catalog } = withPlugin([
      { id: 'closePage', title: '关掉这一页', keys: ['Meta+Alt+W'], layer: 'card' },
      { id: 'bigger', title: '放大', keys: ['Meta+Alt+='], appMenu: 'zoomIn' },
    ]);
    const group = catalog.list().find(({ owner }) => owner === 'openatelier.test-sidebar');
    expect(group?.shortcuts).toEqual([
      {
        id: 'openatelier.test-sidebar:closePage',
        title: '关掉这一页',
        keys: ['Meta+Alt+W'],
        layer: 'card',
      },
      {
        id: 'openatelier.test-sidebar:bigger',
        title: '放大',
        keys: ['Meta+Alt+='],
        layer: 'global',
        appMenu: 'zoomIn',
      },
    ]);
  });

  test('外壳命令写了 appMenu 的，清单里带着它（需求 0281）', () => {
    const { catalog } = setUp();
    const zoom = defineShellCommands({
      zoomIn: {
        title: { 'zh-CN': '放大', en: 'Zoom in' },
        layer: 'global',
        keys: ['Meta+='],
        appMenu: 'zoomIn',
      },
    });
    catalog.registerCommands(Object.values(zoom));
    const shell = catalog.list().find(({ owner }) => owner === 'shell');
    expect(shell?.shortcuts.find(({ id }) => id === 'shell:zoomIn')?.appMenu).toBe('zoomIn');
  });

  test('默认键跟已经占着的撞了：不占这个键，标没绑上', () => {
    const { catalog } = withPlugin([
      { id: 'insert', title: '插一张', keys: ['Meta+D'] },
      { id: 'other', title: '别的', keys: ['Meta+B'] },
      { id: 'again', title: '又一个', keys: ['Meta+B'] },
    ]);
    const group = catalog.list().find(({ owner }) => owner === 'openatelier.test-sidebar');
    expect(group?.shortcuts.map(({ keys, isUnbound }) => ({ keys, isUnbound }))).toEqual([
      { keys: [], isUnbound: true },
      { keys: ['Meta+B'], isUnbound: undefined },
      { keys: [], isUnbound: true },
    ]);
  });
});
