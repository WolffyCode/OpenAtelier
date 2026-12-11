import { PluginTable } from '../plugins/plugin-table.ts';
import {
  defineComponent,
  defineModel,
  hostIdSchema,
  z,
  type Context,
  type FilePicker,
  type PickOptions,
  type PickResult,
} from '@openatelier/sdk';
import { Context as RootContext } from 'cordis';
import { describe, expect, test, vi } from 'vitest';
import { startWorkbench, type WorkbenchRuntime } from '../runtime/workbench-runtime.ts';
import { createMemoryPage } from '../storage/memory-platform.ts';
import { TEST_APP } from '../plugins/app-info.ts';
import { TEST_VIEW } from '../routing/testing.ts';

const HOST = hostIdSchema.parse('host-1');
const OPTIONS: PickOptions = {
  hostId: HOST,
  mode: 'directory',
  title: '添加项目',
  confirmLabel: '添加',
};
const PICKED: PickResult = { hostId: HOST, paths: ['/repo/a'] };

/** 别的插件的页签模型：命令 pick 调 `ctx.filePicker.pick`，把结果原样交回来。它的插件没给模型声明 inject。 */
const pickerUserModel = defineModel({
  type: 'openatelier.test/picker-user',
  params: z.object({}),
  commands: {
    pick: {
      input: z.object({}),
      output: z.unknown(),
      describe: '选一个目录',
      visibility: 'internal',
      risk: 'safe',
    },
  },
  create(ctx: Context, _params: Record<string, never>) {
    return { state: {}, commands: { pick: () => ctx.filePicker.pick(OPTIONS) } };
  },
});

const pickerUser = defineComponent({
  model: pickerUserModel,
  views: { web: { platform: 'web' } },
  tab: { title: () => '选目录', icon: () => 'folder', isDirty: () => false },
});

function installPlugin(root: RootContext, inject: string[], apply: (ctx: Context) => void) {
  return new Promise<void>((resolve) => {
    root.plugin({
      name: `openatelier.test.${inject.join('-')}`,
      inject,
      apply(ctx: Context) {
        apply(ctx);
        resolve();
      },
    });
  });
}

async function setUp() {
  const root = new RootContext();
  const runtime = await startWorkbench({
    pluginTable: new PluginTable(),
    root,
    firstCanvas: { name: '画布 1', icon: 'house' },
    unreadableCanvas: { name: '读不出来的画布', icon: 'triangle-alert' },
    platform: createMemoryPage().platform,
    app: TEST_APP,
  });
  await installPlugin(root, ['components'], (ctx) => ctx.components.register(pickerUser));
  return { root, runtime };
}

async function placePickerUser(runtime: WorkbenchRuntime) {
  const canvasId = runtime.canvasList.getState().activeCanvasId;
  const canvas = canvasId === null ? undefined : runtime.canvas(canvasId);
  if (canvas === undefined) {
    throw new Error('没有当前画布');
  }
  const { tabId } = await canvas.dispatch('createCard', {
    view: TEST_VIEW,
    tab: { kind: 'content', component: pickerUser.id, params: {} },
    size: { w: 6, h: 6 },
    at: { x: 0, y: 0 },
  });
  await vi.waitFor(() => expect(runtime.tabContent(tabId)?.status).toBe('ready'));
  const content = runtime.tabContent(tabId);
  if (content?.status !== 'ready') {
    throw new Error('页签的模型没建好');
  }
  return content.model;
}

describe('文件选择 ctx.filePicker', () => {
  test('别的插件的页签模型直接调 pick，交给文件选择器插件登记的实现', async () => {
    const { root, runtime } = await setUp();
    const pick = vi.fn<FilePicker['pick']>(() => Promise.resolve(PICKED));
    await installPlugin(root, ['filePicker'], (ctx) => ctx.filePicker.register({ pick }));
    const model = await placePickerUser(runtime);
    expect(await model.dispatch('pick', {})).toEqual(PICKED);
    expect(pick).toHaveBeenCalledWith(OPTIONS);
  });

  test('没有装文件选择器时 pick 失败；同时登记两个实现报错；插件卸掉后登记跟着撤掉', async () => {
    const { root, runtime } = await setUp();
    const model = await placePickerUser(runtime);
    await expect(model.dispatch('pick', {})).rejects.toThrow('没有装文件选择器');
    const implementation: FilePicker = { pick: () => Promise.resolve(PICKED) };
    let unregister: (() => Promise<void>) | undefined;
    await installPlugin(root, ['filePicker'], (ctx) => {
      unregister = ctx.filePicker.register(implementation);
    });
    expect(() => runtime.filePicker.register(implementation)).toThrow('已经登记');
    expect(await model.dispatch('pick', {})).toEqual(PICKED);
    await unregister?.();
    await expect(model.dispatch('pick', {})).rejects.toThrow('没有装文件选择器');
  });
});
