import { PluginRoster } from './plugin-roster.ts';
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
import { createTestLocalHost, testHostReport, testSourceOf } from './testing.ts';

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
      const identity = runtime.roster.identityOf(ctx.fiber);
      expect(identity?.manifest.id).toBe(PLUGIN);
      return { state: { owner: identity?.manifest.id, role: identity?.role }, commands: {} };
    },
  });
}

async function setup() {
  const root = new RootContext();
  roots.push(root);
  // 停用、启用这个插件经假本机 host 报（页面跟着 host 起停前端半，需求 0111）
  const host = createTestLocalHost({ root });
  const runtime = await startWorkbench({
    roster: new PluginRoster(),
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
  await runtime.installedPlugins.install([
    testSourceOf({
      id: PLUGIN,
      inject: ['components', 'cardTypes', 'settingsTabs', 'overlays'],
      components: [COMPONENT, OVERLAY],
      apply(ctx) {
        ctx.components.register(component);
        ctx.cardTypes.register(
          defineCardType({
            id: COMPONENT,
            title: '归属',
            icon: 'house',
            color: 'teal',
            defaultSize: { w: 6, h: 6 },
            component: COMPONENT,
          }),
        );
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
    }),
  ]);
  return { root, runtime, contexts, overlay, host };
}

describe('模型归属（0109）', () => {
  test('页签、设置卡、弹层在 create 内已经属于登记它的插件，子 fiber 沿用该归属', async () => {
    const { root, runtime, contexts, overlay } = await setup();
    const canvasId = runtime.canvasList.getState().activeCanvasId;
    if (canvasId === null) {
      throw new Error('没有画布');
    }
    const created = await runtime.createBlankCard({ canvasId, at: { col: 0, row: 0 }, viewCol: 0 });
    await runtime.fillBlankTab({ canvasId, tabId: created.tabId, cardTypeId: COMPONENT });
    await runtime.settings.open(`${PLUGIN}/settings`);
    const outcome = root.overlays.open(overlay, {});
    await vi.waitFor(() => expect(runtime.overlays.current()).toBeDefined());
    expect(contexts).toHaveLength(3);
    for (const ctx of contexts) {
      expect(runtime.roster.identityOf(ctx.fiber)).toMatchObject({
        manifest: { id: PLUGIN },
        role: 'third-party',
      });
      const child = ctx.plugin({
        apply(childCtx: Context) {
          expect(runtime.roster.identityOf(childCtx.fiber)?.manifest.id).toBe(PLUGIN);
        },
      });
      await child;
    }
    expect(runtime.overlays.current()?.model.getState()).toEqual({
      owner: PLUGIN,
      role: 'third-party',
    });
    runtime.overlays.dismiss();
    await outcome;
  });

  test('模型销毁和组件撤销都清理归属，重启插件后模型使用新的身份', async () => {
    const { root, runtime, overlay, contexts, host } = await setup();
    const first = root.overlays.open(overlay, {});
    await vi.waitFor(() => expect(runtime.overlays.current()).toBeDefined());
    const oldContext = contexts[0];
    if (oldContext === undefined) {
      throw new Error('没有模型');
    }
    runtime.overlays.dismiss();
    await first;
    await vi.waitFor(() => expect(runtime.roster.identityOf(oldContext.fiber)).toBeUndefined());
    host.report([testHostReport(PLUGIN, 'disabled')]);
    await runtime.installedPlugins.whenReconciled();
    runtime.roster.adopt(root, COMPONENT);
    expect(runtime.roster.identityOf(root.fiber)).toBeUndefined();
    host.report([testHostReport(PLUGIN, 'running')]);
    await runtime.installedPlugins.whenReconciled();
    const reopened = root.overlays.open(overlay, {});
    await vi.waitFor(() =>
      expect(runtime.overlays.current()?.model.getState()).toMatchObject({ owner: PLUGIN }),
    );
    runtime.overlays.dismiss();
    await reopened;
  });
});
