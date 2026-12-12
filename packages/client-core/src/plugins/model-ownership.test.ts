import { PluginTable } from './plugin-table.ts';
import {
  createTabId,
  defineComponent,
  defineCardType,
  defineModel,
  z,
  type ComponentHostCallbacks,
  type Context,
} from '@openatelier/sdk';
import { Context as RootContext } from 'cordis';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { startWorkbench, type WorkbenchRuntime } from '../runtime/workbench-runtime.ts';
import { createMemoryPage } from '../storage/memory-platform.ts';
import {
  createTestLocalHost,
  createTestPageLoader,
  type TestPluginSpec,
  TEST_APP,
} from './testing.ts';

const PLUGIN = 'alice.owner';
const COMPONENT = `${PLUGIN}/card`;
const roots: Context[] = [];
// 这里不往别处开：打开请求一律拒
const NO_OPEN: ComponentHostCallbacks = {
  open: {
    request: () => Promise.resolve({ status: 'rejected', reason: 'no-acceptor' }),
    locate: () => [],
    focus: () => Promise.resolve({ status: 'rejected', reason: 'not-found' }),
  },
};
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => root.fiber.dispose()));
});

function probeModel(type: string, runtime: WorkbenchRuntime, contexts: Context[]) {
  return defineModel({
    type,
    params: z.object({}),
    commands: {},
    create(ctx: Context, _params: Record<string, never>) {
      contexts.push(ctx);
      const identity = runtime.pluginTable.identityOf(ctx.fiber);
      expect(identity?.id).toBe(PLUGIN);
      return { state: { owner: identity?.id, kind: identity?.kind }, commands: {} };
    },
  });
}

async function setup() {
  const root = new RootContext();
  roots.push(root);
  // 撤掉、重新登记这个插件经假本机 host 的注册表（页面跟着它起停前端部分，需求 0242）
  const host = createTestLocalHost({ root });
  const runtime = await startWorkbench({
    pluginTable: new PluginTable(),
    root,
    platform: createMemoryPage().platform,
    firstCanvas: { name: '归属测试', icon: 'house' },
    unreadableCanvas: { name: '读不出来', icon: 'alert' },
    app: TEST_APP,
  });
  const contexts: Context[] = [];
  const views = { web: { platform: 'web' } } as const;
  const component = defineComponent({
    model: probeModel(COMPONENT, runtime, contexts),
    views,
    tab: { title: () => '归属', icon: () => 'house', isDirty: () => false },
  });
  const pages = createTestPageLoader({ root, pluginTable: runtime.pluginTable, host });
  const cardType = defineCardType({
    id: COMPONENT,
    title: '归属',
    icon: 'house',
    color: 'teal',
    defaultSize: { w: 6, h: 6 },
    component: COMPONENT,
  });
  const spec: TestPluginSpec = {
    id: PLUGIN,
    inject: ['components', 'cardTypes'],
    components: [COMPONENT],
    cardTypes: [cardType],
    apply(ctx) {
      ctx.components.register(component);
      ctx.cardTypes.register(cardType);
    },
  };
  const uninstall = await pages.install(spec);
  return { root, runtime, contexts, uninstall, reinstall: () => pages.install(spec) };
}

describe('模型归属（0109）', () => {
  test('页签、设置卡（不在画布上、直接挂在组件宿主上的内容）在 create 内已经属于登记它的插件，子 fiber 沿用该归属', async () => {
    const { runtime, contexts } = await setup();
    const canvasId = runtime.canvasList.getState().activeCanvasId;
    if (canvasId === null) {
      throw new Error('没有画布');
    }
    const created = await runtime.createBlankCard({ canvasId, at: { x: 0, y: 0 } });
    await runtime.fillBlankTab({ canvasId, tabId: created.tabId, cardTypeId: COMPONENT });
    const cardContentId = createTabId();
    runtime.componentHost.mount({
      tabId: cardContentId,
      componentId: COMPONENT,
      params: {},
      host: NO_OPEN,
    });
    await runtime.componentHost.whenReady(cardContentId);
    expect(contexts).toHaveLength(2);
    for (const ctx of contexts) {
      expect(runtime.pluginTable.identityOf(ctx.fiber)).toMatchObject({
        id: PLUGIN,
        kind: 'personal',
      });
      const child = ctx.plugin({
        apply(childCtx: Context) {
          expect(runtime.pluginTable.identityOf(childCtx.fiber)?.id).toBe(PLUGIN);
        },
      });
      await child;
    }
    const model = await runtime.componentHost.whenReady(created.tabId);
    expect(model?.getState()).toEqual({ owner: PLUGIN, kind: 'personal' });
  });

  test('组件撤销时模型销毁、归属清掉，重启插件后模型使用新的身份', async () => {
    const { root, runtime, contexts, uninstall, reinstall } = await setup();
    const canvasId = runtime.canvasList.getState().activeCanvasId;
    if (canvasId === null) {
      throw new Error('没有画布');
    }
    const created = await runtime.createBlankCard({ canvasId, at: { x: 0, y: 0 } });
    await runtime.fillBlankTab({ canvasId, tabId: created.tabId, cardTypeId: COMPONENT });
    const oldContext = contexts[0];
    if (oldContext === undefined) {
      throw new Error('没有模型');
    }
    await uninstall();
    await vi.waitFor(() =>
      expect(runtime.pluginTable.identityOf(oldContext.fiber)).toBeUndefined(),
    );
    runtime.pluginTable.adopt(root, COMPONENT);
    expect(runtime.pluginTable.identityOf(root.fiber)).toBeUndefined();
    await reinstall();
    await vi.waitFor(() => expect(contexts).toHaveLength(2));
    const model = await runtime.componentHost.whenReady(created.tabId);
    expect(model?.getState()).toMatchObject({ owner: PLUGIN });
  });
});
