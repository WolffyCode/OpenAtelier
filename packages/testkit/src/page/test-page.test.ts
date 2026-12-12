import { createElement } from 'react';
import { expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { startTestPage, type TestPagePlugin } from './index.ts';

interface LabelApi {
  label(): string;
}

function isLabelApi(api: object): api is LabelApi {
  return typeof Reflect.get(api, 'label') === 'function';
}

const ROOT_TEXT = '假画布的根';

// 写在测试里的系统插件：往画布层挂根、交一个测试接口
const fakeCanvas: TestPagePlugin = {
  id: 'openatelier.fake-canvas',
  kind: 'system',
  uiRole: 'canvas',
  module: {
    apply: (ctx) => {
      ctx.layers.mount('canvas', () => createElement('p', null, ROOT_TEXT));
      ctx.testing?.expose({ label: () => '假画布' });
    },
  },
};

test('装进内核页面的系统插件：挂在画布层的根画出来，经 ctx.testing 交的接口拿得到，工作台没记错误', async () => {
  const testPage = await startTestPage({ plugins: [fakeCanvas] });
  await expect.element(page.getByText(ROOT_TEXT)).toBeVisible();
  expect(testPage.testApi(fakeCanvas.id, isLabelApi).label()).toBe('假画布');
  expect(testPage.errors()).toEqual([]);
});

test('插件没交测试接口、或者形状不对：testApi 抛错', async () => {
  const silent: TestPagePlugin = { ...fakeCanvas, module: { apply: () => undefined } };
  const testPage = await startTestPage({ plugins: [silent] });
  expect(() => testPage.testApi(silent.id, isLabelApi)).toThrow('没交测试接口');
});

test('插件起不来：startTestPage 抛错，带上原因', async () => {
  const failing: TestPagePlugin = {
    ...fakeCanvas,
    module: {
      apply: () => {
        throw new Error('故意起不来');
      },
    },
  };
  await expect(startTestPage({ plugins: [failing] })).rejects.toThrow('故意起不来');
});
