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
});
