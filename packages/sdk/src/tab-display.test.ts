import type { Context } from 'cordis';
import { z } from 'zod';
import { defineComponent } from './component.ts';
import { defineModel } from './model.ts';
import { describe, expect, test, vi } from 'vitest';
import { describeTab } from './tab-display.ts';

const model = defineModel({
  type: 'openatelier.test/note',
  params: z.object({}),
  commands: {},
  create(_ctx: Context, _params: Record<string, never>) {
    return { state: { title: '我的便签' }, commands: {} };
  },
});
const fallback = { title: '便签', icon: 'note' };
const boom = (): never => {
  throw new Error('坏了');
};

function component(
  tab: Parameters<typeof defineComponent<{ title: string }, Record<string, never>>>[0]['tab'],
) {
  return defineComponent({ model, views: { web: { platform: 'web' } }, tab });
}

describe('页签条上显示什么', () => {
  test('组件给的标题、图标、未保存标记', () => {
    const note = component({
      title: (state) => state.title,
      icon: () => 'pencil',
      isDirty: () => true,
    });
    const display = describeTab({
      component: note,
      state: { title: '我的便签' },
      fallback,
      onError: vi.fn<(callbackName: string, error: unknown) => void>(),
    });
    expect(display).toEqual({
      title: '我的便签',
      originalTitle: '我的便签',
      alias: null,
      icon: 'pencil',
      isDirty: true,
    });
  });

  test('没有组件（建模型中、建失败、没登记）时用卡片类型的名字和图标，不算未保存', () => {
    expect(
      describeTab({
        component: undefined,
        state: undefined,
        fallback,
        onError: vi.fn<(callbackName: string, error: unknown) => void>(),
      }),
    ).toEqual({ ...fallback, originalTitle: fallback.title, alias: null, isDirty: false });
  });

  test('标题、图标出错用卡片类型的顶上；未保存标记出错按有处理；每处出错都报告', () => {
    const onError = vi.fn<(callbackName: string, error: unknown) => void>();
    const broken = component({ title: boom, icon: boom, isDirty: boom });
    expect(describeTab({ component: broken, state: {}, fallback, onError })).toEqual({
      ...fallback,
      originalTitle: fallback.title,
      alias: null,
      isDirty: true,
    });
    expect(onError.mock.calls.map(([name]) => name)).toEqual([
      'tab.title',
      'tab.icon',
      'tab.isDirty',
    ]);
  });

  test('改过名的页签显示别名，原名留着给悬停和「恢复原名」用（需求 0151）', () => {
    const onError = vi.fn<(callbackName: string, error: unknown) => void>();
    const note = component({
      title: (state) => state.title,
      icon: () => 'pencil',
      isDirty: () => false,
    });
    expect(
      describeTab({
        component: note,
        state: { title: '我的便签' },
        fallback,
        onError,
        alias: '周报',
      }),
    ).toMatchObject({ title: '周报', originalTitle: '我的便签', alias: '周报' });
    expect(
      describeTab({ component: undefined, state: undefined, fallback, onError, alias: '周报' }),
    ).toMatchObject({ title: '周报', originalTitle: fallback.title, alias: '周报' });
    const broken = component({ title: boom, icon: boom, isDirty: boom });
    expect(
      describeTab({ component: broken, state: {}, fallback, onError, alias: '周报' }),
    ).toMatchObject({ title: '周报', originalTitle: fallback.title });
  });
});
