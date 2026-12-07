import { createTestModel } from '@openatelier/testkit';
import { expect, test } from 'vitest';
import { cardModel } from './card.ts';

test('卡片通过模型命令更新计数', async () => {
  const model = await createTestModel(cardModel);
  expect(model.getState()).toEqual({ count: 0 });
  await model.dispatch('increment', {});
  expect(model.getState()).toEqual({ count: 1 });
});
