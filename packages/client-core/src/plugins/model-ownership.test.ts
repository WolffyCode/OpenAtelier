import { PluginTable } from './plugin-table.ts';
import {
  defineComponent,
  defineCardType,
  defineModel,
  defineOverlay,
  defineSettingsTab,
  z,
  type Context,
} from '@openatelier/sdk';
import { Context as RootContext } from 'cordis';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { startWorkbench, type WorkbenchRuntime } from '../runtime/workbench-runtime.ts';
import { createMemoryPage } from '../storage/memory-platform.ts';
import { TEST_APP } from './app-info.ts';
import { createTestLocalHost, createTestPageLoader, type TestPluginSpec } from './testing.ts';

const PLUGIN = 'alice.owner';
const COMPONENT = `${PLUGIN}/card`;
const OVERLAY = `${PLUGIN}/overlay`;
const roots: Context[] = [];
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
    unreadableCanvas: { name: '读不出来', icon: 'triangle-alert' },
    app: TEST_APP,
  });
  const contexts: Context[] = [];
  const views = { web: { platform: 'web' } } as const;
  const component = defineComponent({
    model: probeModel(COMPONENT, runtime, contexts),
    views,
    tab: { title: () => '归属', icon: () => 'house', isDirty: () => false },
  });
  const overlay = defineOverlay({
    model: probeModel(OVERLAY, runtime, contexts),
    views,
    title: () => '归属',
    result: z.void(),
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
    inject: ['components', 'cardTypes', 'settingsTabs', 'overlays'],
    components: [COMPONENT, OVERLAY],
    cardTypes: [cardType],
    apply(ctx) {
      ctx.components.register(component);
      ctx.cardTypes.register(cardType);
      ctx.overlays.register(overlay);
      ctx.settingsTabs.register(
        defineSettingsTab({
          id: `${PLUGIN}/settings`,
          title: '归属',
          icon: 'house',
          color: 'teal',
          columns: [{ width: 'form', components: [COMPONENT] }],
        }),
      );
    },
  };
  const uninstall = await pages.install(spec);
  return { root, runtime, contexts, overlay, uninstall, reinstall: () => pages.install(spec) };
}

describe('模型归属（0109）', () => {
  test('页签、设置卡、弹层在 create 内已经属于登记它的插件，子 fiber 沿用该归属', async () => {
    const { root, runtime, contexts, overlay } = await setup();
    const canvasId = runtime.canvasList.getState().activeCanvasId;
    if (canvasId === null) {
      throw new Error('没有画布');
    }
    const created = await runtime.createBlankCard({ canvasId, at: { x: 0, y: 0 } });
    await runtime.fillBlankTab({ canvasId, tabId: created.tabId, cardTypeId: COMPONENT });
    await runtime.settings.open(`${PLUGIN}/settings`);
    const outcome = root.overlays.open(overlay, {});
    await vi.waitFor(() => expect(runtime.overlays.current()).toBeDefined());
    expect(contexts).toHaveLength(3);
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
    expect(runtime.overlays.current()?.model.getState()).toEqual({
      owner: PLUGIN,
      kind: 'personal',
    });
    runtime.overlays.dismiss();
    await outcome;
  });

  test('模型销毁和组件撤销都清理归属，重启插件后模型使用新的身份', async () => {
    const { root, runtime, overlay, contexts, uninstall, reinstall } = await setup();
    const first = root.overlays.open(overlay, {});
    await vi.waitFor(() => expect(runtime.overlays.current()).toBeDefined());
    const oldContext = contexts[0];
    if (oldContext === undefined) {
      throw new Error('没有模型');
    }
    runtime.overlays.dismiss();
    await first;
    await vi.waitFor(() =>
      expect(runtime.pluginTable.identityOf(oldContext.fiber)).toBeUndefined(),
    );
    await uninstall();
    runtime.pluginTable.adopt(root, COMPONENT);
    expect(runtime.pluginTable.identityOf(root.fiber)).toBeUndefined();
    await reinstall();
    const reopened = root.overlays.open(overlay, {});
    await vi.waitFor(() =>
      expect(runtime.overlays.current()?.model.getState()).toMatchObject({ owner: PLUGIN }),
    );
    runtime.overlays.dismiss();
    await reopened;
  });
});
