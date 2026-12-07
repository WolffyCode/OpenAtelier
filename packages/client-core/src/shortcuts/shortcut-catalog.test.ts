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
  const components = new ComponentRegistryService(root);
  const cardTypes = new CardTypeRegistryService(root);
  const overlays = new OverlayRegistryService(root);
  const catalog = new ShortcutCatalogService(root, { components, cardTypes, overlays });
  return { components, cardTypes, overlays, catalog };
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
    components.register(component('openatelier.agents/tree', { name: '对话树' }));
    components.register(component('openatelier.agents/chat', { name: '对话' }));
    components.register(component('openatelier.agents/plain', { hasShortcuts: false }));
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
        owner: 'openatelier.agents/chat',
        title: '对话',
        source: 'component',
        shortcuts: [
          {
            id: 'openatelier.agents/chat:search',
            title: '搜索',
            keys: ['Mod+F'],
            layer: 'content',
          },
        ],
      },
      {
        owner: 'openatelier.agents/tree',
        title: '对话树',
        source: 'component',
        shortcuts: [
          {
            id: 'openatelier.agents/tree:search',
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
    components.register(component('openatelier.demo/counter'));
    components.register(component('openatelier.demo/loose'));
    cardTypes.register(
      defineCardType({
        id: 'openatelier.demo/counter',
        title: '计数器',
        icon: 'calculator',
        color: 'blue',
        defaultSize: { w: 6, h: 4 },
        component: 'openatelier.demo/counter',
      }),
    );
    const titles = catalog.list().map((group) => group.title);
    expect(titles.slice(1)).toEqual(['计数器', 'openatelier.demo/loose']);
  });

  test('装上、卸掉组件和弹层、补上卡片类型都通知订阅者；没变时两次拿到同一个数组', async () => {
    const { catalog, components } = setUp();
    const listener = vi.fn<() => void>();
    const unsubscribe = catalog.subscribe(listener);
    const unregister = components.register(component('openatelier.agents/tree'));
    expect(listener).toHaveBeenCalledTimes(1);
    expect(catalog.list()).toBe(catalog.list());
    expect(catalog.list()).toHaveLength(2);
    await unregister();
    expect(listener).toHaveBeenCalledTimes(2);
    expect(catalog.list()).toHaveLength(1);
    unsubscribe();
    components.register(component('openatelier.agents/chat'));
    expect(listener).toHaveBeenCalledTimes(2);
  });
});
