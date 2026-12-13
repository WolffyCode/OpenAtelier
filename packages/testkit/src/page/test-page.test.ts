import { clientAppUpdateContract, type AppUpdateApi } from '@openatelier/sdk';
import { act, createElement } from 'react';
import { expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { asUserGesture, createFakeAppUpdate, startTestPage, type TestPagePlugin } from './index.ts';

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

interface UpdateProbe {
  update(): AppUpdateApi;
}

function isUpdateProbe(api: object): api is UpdateProbe {
  return typeof Reflect.get(api, 'update') === 'function';
}

// 写在测试里的系统插件：经门面拿软件更新，交出来给用例调（侧边栏的齿轮点、设置的「关于」就是这样用的）
const updateReader: TestPagePlugin = {
  id: 'openatelier.fake-sidebar',
  kind: 'system',
  requires: { services: { [clientAppUpdateContract.name]: clientAppUpdateContract.version } },
  module: {
    apply: (ctx) => {
      const update = ctx.services.use(clientAppUpdateContract);
      ctx.testing?.expose({ update: () => update });
    },
  },
};

test('交了软件更新的假入口（需求 0291）：系统插件经门面读到状态和提醒，装要在亲手点的那一下里', async () => {
  const fake = createFakeAppUpdate();
  const testPage = await startTestPage({ plugins: [updateReader], appUpdate: fake.entry });
  const update = testPage.testApi(updateReader.id, isUpdateProbe).update();
  expect(update.view().signal).toBe('none');
  act(() => fake.show({ phase: 'ready', current: '1.0.0-beta' }));
  expect(update.view().signal).toBe('info');
  expect(update.canInstall()).toBe(true);

  expect(() => update.install('1.0.1-beta')).toThrow(
    expect.objectContaining({ code: 'PERMISSION_DENIED' }),
  );
  expect(fake.actions.install).not.toHaveBeenCalled();
  await asUserGesture(() => update.install('1.0.1-beta'));
  expect(fake.actions.install).toHaveBeenCalledWith('1.0.1-beta');
});
