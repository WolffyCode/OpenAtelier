import { defineCardType, defineComponent, defineModel, z, type Context } from '@openatelier/sdk';
import { Context as RootContext } from 'cordis';
import { describe, expect, test, vi } from 'vitest';
import { PluginTable } from '../plugins/plugin-table.ts';
import { CardTypeRegistryService } from './card-type-registry.ts';
import { ComponentRegistryService } from './component-registry.ts';

const model = defineModel({
  type: 'openatelier.test/note',
  params: z.object({}),
  commands: {},
  create(_ctx: Context, _params: Record<string, never>) {
    return { state: {}, commands: {} };
  },
});
const note = defineComponent({
  model,
  views: { web: { platform: 'web' } },
  tab: { title: () => '便签', icon: () => 'sticky-note', isDirty: () => false },
});
function cardType(id: string, component = 'openatelier.test/note') {
  return defineCardType({
    id,
    title: id,
    icon: 'square',
    color: 'teal',
    defaultSize: { w: 6, h: 6 },
    component,
  });
}

function setUp() {
  const root = new RootContext();
  const pluginTable = new PluginTable();
  return {
    root,
    components: new ComponentRegistryService(root, pluginTable),
    cardTypes: new CardTypeRegistryService(root, pluginTable),
  };
}

function waitForPlugin(root: RootContext, apply: (ctx: Context) => void) {
  return new Promise<{ dispose: () => Promise<void> }>((resolve) => {
    const fiber = root.plugin({
      name: 'openatelier.test',
      inject: ['components', 'cardTypes'],
      apply(ctx: Context) {
        apply(ctx);
        resolve({ dispose: () => fiber.dispose() });
      },
    });
  });
}

describe('组件和卡片类型的登记表', () => {
  test('插件经 ctx 登记；插件卸掉时登记自动撤掉，并通知订阅者', async () => {
    const { root, components, cardTypes } = setUp();
    const listener = vi.fn<() => void>();
    cardTypes.subscribe(listener);
    const plugin = await waitForPlugin(root, (ctx) => {
      ctx.components.register(note);
      ctx.cardTypes.register(cardType('openatelier.test/note'));
    });
    expect(components.get(note.id)).toBe(note);
    expect(cardTypes.get('openatelier.test/note')?.component).toBe(note.id);
    await plugin.dispose();
    expect(components.get(note.id)).toBeUndefined();
    expect(cardTypes.list()).toEqual([]);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  test('同一个 id 登记两次报错', () => {
    const { components, cardTypes } = setUp();
    components.register(note);
    cardTypes.register(cardType('openatelier.test/note'));
    expect(() => components.register(note)).toThrow('已经登记过了');
    expect(() => cardTypes.register(cardType('openatelier.test/note'))).toThrow('已经登记过了');
  });

  test('卡片类型按 id 排序，登记表没变时返回同一个数组', () => {
    const { cardTypes } = setUp();
    cardTypes.register(cardType('openatelier.test/zeta'));
    cardTypes.register(cardType('openatelier.test/alpha'));
    const first = cardTypes.list();
    expect(first.map((each) => each.id)).toEqual([
      'openatelier.test/alpha',
      'openatelier.test/zeta',
    ]);
    expect(cardTypes.list()).toBe(first);
  });

  test('按组件找卡片类型时取 id 排序后的第一种', () => {
    const { cardTypes } = setUp();
    cardTypes.register(cardType('openatelier.test/second'));
    cardTypes.register(cardType('openatelier.test/first'));
    cardTypes.register(cardType('openatelier.test/other', 'openatelier.test/other'));
    expect(cardTypes.findByComponent('openatelier.test/note')?.id).toBe('openatelier.test/first');
    expect(cardTypes.findByComponent('openatelier.test/none')).toBeUndefined();
  });

  test('撤掉一个组件的登记后可以重新登记', async () => {
    const { components } = setUp();
    const unregister = components.register(note);
    await unregister();
    expect(() => components.register(note)).not.toThrow();
  });
});
