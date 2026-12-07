import { defineComponent, defineModel, z, type Context } from '@openatelier/sdk';
import { describe, expect, test, vi } from 'vitest';
import { listTabMenuItems } from './tab-menu-items.ts';

const EMPTY_INPUT = z.object({});

const counter = defineModel({
  type: 'openatelier.test/counter',
  params: EMPTY_INPUT,
  commands: {
    reset: {
      input: EMPTY_INPUT,
      output: z.void(),
      describe: '清零',
      visibility: 'internal',
      risk: 'safe',
    },
  },
  create(_ctx: Context, _params: Record<string, never>) {
    return { state: { count: 0 }, commands: { reset: () => undefined } };
  },
});
const reset = { command: 'reset', input: {} } as const;
const boom = (): never => {
  throw new Error('坏了');
};

type CounterMenus = NonNullable<
  Parameters<typeof defineComponent<{ count: number }, typeof counter.commands>>[0]['menus']
>;

function componentWith(menus: CounterMenus) {
  return defineComponent({
    model: counter,
    views: { web: { platform: 'web' } },
    tab: { title: () => '计数', icon: () => 'calculator', isDirty: () => false },
    menus,
  });
}

describe('页签菜单中间那段列哪些（需求 0075）', () => {
  test('按声明的先后；when 不满足的不列，isEnabled 不满足的灰着；都不写就列、能点', () => {
    const component = componentWith([
      { id: 'always', title: '一直有', ...reset },
      { id: 'positive', title: '大于零才有', ...reset, when: (state) => state.count > 0 },
      { id: 'nonzero', title: '不是零才能点', ...reset, isEnabled: (state) => state.count !== 0 },
    ]);
    const onError = vi.fn<(callbackName: string, error: unknown) => void>();
    const items = listTabMenuItems({ component, state: { count: 0 }, onError });
    expect(items.map((item) => [item.menu.id, item.isEnabled])).toEqual([
      ['always', true],
      ['nonzero', false],
    ]);
    expect(onError).not.toHaveBeenCalled();
  });

  test('回调出错只影响那一项：when 出错不列，isEnabled 出错灰着，都报告出来', () => {
    const component = componentWith([
      { id: 'badWhen', title: '列不列算不出来', ...reset, when: boom },
      { id: 'badEnabled', title: '能不能点算不出来', ...reset, isEnabled: boom },
      { id: 'fine', title: '好好的', ...reset },
    ]);
    const onError = vi.fn<(callbackName: string, error: unknown) => void>();
    const items = listTabMenuItems({ component, state: { count: 0 }, onError });
    expect(items.map((item) => [item.menu.id, item.isEnabled])).toEqual([
      ['badEnabled', false],
      ['fine', true],
    ]);
    expect(onError.mock.calls.map(([callbackName]) => callbackName)).toEqual([
      'menus.badWhen.when',
      'menus.badEnabled.isEnabled',
    ]);
  });
});
