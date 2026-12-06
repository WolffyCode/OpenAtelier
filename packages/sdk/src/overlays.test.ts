import { describe, expect, test } from 'vitest';
import { defineModel, defineOverlay, z, type Context } from './index.ts';

const answerModel = defineModel({
  type: 'openatelier.test/answer',
  params: z.object({ question: z.string() }),
  commands: {},
  create(_ctx: Context, params: { question: string }) {
    return { state: { question: params.question }, commands: {} };
  },
});
const view = { platform: 'web' } as const;

describe('插件弹层的定义', () => {
  test('弹层的 id 就是模型的类型 id，标题从模型状态算出来', () => {
    const overlay = defineOverlay({
      model: answerModel,
      result: z.object({ answer: z.string() }),
      views: { web: view },
      title: (state) => state.question,
    });
    expect(overlay.id).toBe('openatelier.test/answer');
    expect(overlay.title({ question: '吃了吗' })).toBe('吃了吗');
    expect(overlay.result.parse({ answer: '吃了' })).toEqual({ answer: '吃了' });
  });

  test('弹层也能声明快捷键：id 重复、指向不存在的命令时报错，没写的是空的（需求 0045）', () => {
    const base = {
      model: answerModel,
      result: z.object({ answer: z.string() }),
      views: { web: view },
      title: () => '提问',
    };
    expect(defineOverlay(base).shortcuts).toEqual([]);
    const goUp = { id: 'goUp', title: '上一级', keys: ['Mod+ArrowUp'] };
    expect(defineOverlay({ ...base, shortcuts: [goUp] }).shortcuts).toEqual([goUp]);
    expect(() => defineOverlay({ ...base, shortcuts: [goUp, goUp] })).toThrow(
      '快捷键 id重复了：goUp',
    );
    expect(() =>
      defineOverlay({
        ...base,
        // @ts-expect-error 故意指向不存在的命令
        shortcuts: [{ ...goUp, command: 'missing', input: {} }],
      }),
    ).toThrow('不存在的命令 missing');
  });

  test('弹层可以起个名字，快捷键清单里这一组用它；标题要有模型状态才算得出来（需求 0048）', () => {
    const base = {
      model: answerModel,
      result: z.object({ answer: z.string() }),
      views: { web: view },
      title: () => '吃了吗',
    };
    expect(defineOverlay({ ...base, name: '提问' }).name).toBe('提问');
    expect(defineOverlay(base).name).toBeUndefined();
  });
});
