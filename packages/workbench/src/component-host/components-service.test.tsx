// 组件宿主门面挂内容（需求 0269）：设置变成插件以后经门面挂它的卡、等模型建好；门面只收挂内容的那几样
import {
  createTabId,
  defineComponent,
  defineModel,
  z,
  type ComponentHostCallbacks,
  type Context,
} from '@openatelier/sdk';
import { useContentFit, webView } from '@openatelier/ui';
import type { ReactNode } from 'react';
import { expect, onTestFinished, test } from 'vitest';
import { renderInWorkbench, startWorkbenchWithLocalHost, testNote } from '../testing.tsx';
import { componentsServiceOf } from './components-service.tsx';

const NO_HOST: ComponentHostCallbacks = {
  open: {
    request: () => Promise.reject(new Error('这条测试不打开东西')),
    locate: () => [],
    focus: () => Promise.reject(new Error('这条测试不打开东西')),
  },
};

const OFF_GRID_SIZE = { width: 300, height: 0, cols: 0, rows: 0 } as const;

// 视图在 data-fit-probe 上写出它拿到的是照外框画还是按内容长高
function FitView(): ReactNode {
  return <p data-fit-probe={useContentFit()} />;
}

function probedFits(): (string | null)[] {
  return [...document.querySelectorAll('[data-fit-probe]')].map((element) =>
    element.getAttribute('data-fit-probe'),
  );
}

const fitProbe = defineComponent({
  model: defineModel({
    type: 'openatelier.test/fit-probe',
    params: z.object({}),
    commands: {},
    create(_ctx: Context, _params: Record<string, never>) {
      return { state: {}, commands: {} };
    },
  }),
  views: { web: webView(FitView) },
  tab: { title: () => '量排法', icon: () => 'note', isDirty: () => false },
});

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

test('画内容时把照外框画还是按内容长高交给视图；不写是照外框画（需求 0270 一审 S1）', async () => {
  const { runtime, components } = await startComponents();
  runtime.components.register(fitProbe);
  const [fitted, framed] = [createTabId(), createTabId()];
  for (const tabId of [fitted, framed]) {
    components
      .mount({ tabId, componentId: fitProbe.id, params: {}, host: NO_HOST })
      .setActive(true);
    await components.whenReady(tabId);
  }
  const situation = { size: OFF_GRID_SIZE, isFocused: false, isReadOnly: false };
  await renderInWorkbench(
    <>
      {components.render(fitted, { ...situation, fit: 'content' })}
      {components.render(framed, situation)}
    </>,
    { runtime },
  );
  await expect.poll(probedFits).toEqual(['content', 'frame']);
});
