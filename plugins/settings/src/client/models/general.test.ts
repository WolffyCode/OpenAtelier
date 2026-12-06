import { createTestModel } from '@openatelier/testkit';
import { describe, expect, test } from 'vitest';
import { createGeneralModel } from './general.ts';

describe('「通用」（需求 0048）', () => {
  test('版本由入口给；还没发过版（0.0.0）时没有版本号，界面写「开发版」', async () => {
    const released = await createTestModel(createGeneralModel('1.2.0'));
    expect(released.getState()).toMatchObject({ version: '1.2.0', license: 'Apache-2.0' });
    const unreleased = await createTestModel(createGeneralModel('0.0.0'));
    expect(unreleased.getState().version).toBeNull();
  });

  test('从搜索跳过来：记下要露出哪一行', async () => {
    const model = await createTestModel(createGeneralModel('1.2.0'));
    await model.dispatch('reveal', { target: {}, hints: { row: 'license' } });
    expect(model.getState().revealed).toEqual({ row: 'license', count: 1 });
  });
});
