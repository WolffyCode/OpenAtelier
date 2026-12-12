// 组件宿主门面挂内容（需求 0269）：设置变成插件以后经门面挂它的卡、等模型建好；门面只收挂内容的那几样
import { createTabId } from '@openatelier/client-core';
import type { ComponentHostCallbacks } from '@openatelier/sdk';
import { expect, onTestFinished, test } from 'vitest';
import { startWorkbenchWithLocalHost, testNote } from '../testing.tsx';
import { componentsServiceOf } from './components-service.tsx';

const NO_HOST: ComponentHostCallbacks = {
  open: {
    request: () => Promise.reject(new Error('这条测试不打开东西')),
    locate: () => [],
    focus: () => Promise.reject(new Error('这条测试不打开东西')),
  },
};

async function startComponents() {
  const kernel = await startWorkbenchWithLocalHost();
  onTestFinished(() => kernel.runtime.dispose());
  return { runtime: kernel.runtime, components: componentsServiceOf(kernel.runtime) };
}

test('经门面挂上的内容由内核建模型：whenReady 等到建好的模型，model 读得到；撤了以后读不到', async () => {
  const { components } = await startComponents();
  const tabId = createTabId();
  const mounted = components.mount({
    tabId,
    componentId: testNote.component.id,
    params: {},
    host: NO_HOST,
  });
  const model = await components.whenReady(tabId);
  expect(model?.getState()).toEqual({ text: '' });
  expect(components.model(tabId)?.model).toBe(model);
  mounted.release('reload');
  expect(components.model(tabId)).toBeUndefined();
  await expect(components.whenReady(tabId)).resolves.toBeUndefined();
});

test('门面只收挂内容的那几样：多塞的存储不交给组件宿主', async () => {
  const { components } = await startComponents();
  const tabId = createTabId();
  const smuggled = {
    tabId,
    componentId: testNote.component.id,
    params: {},
    host: NO_HOST,
    storage: { isReadOnly: () => true },
  };
  components.mount(smuggled);
  const model = await components.whenReady(tabId);
  // 有存储的内容按存储的只读拒掉写；没交下去就照常能写
  await model?.dispatch('write', { text: '能写' });
  expect(model?.getState()).toEqual({ text: '能写' });
});
