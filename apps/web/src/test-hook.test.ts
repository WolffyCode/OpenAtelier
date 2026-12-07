import {
  PluginRoster,
  ConfigService,
  createClientRoot,
  createMemoryPage,
  HostsService,
  startWorkbench,
  TEST_APP,
} from '@openatelier/client-core';
import * as filePicker from '@openatelier/plugin-file-picker';
import filePickerManifest from '@openatelier/plugin-file-picker/plugin.json' with { type: 'json' };
import * as demoSettings from '@openatelier/plugin-demo-settings';
import { config as demoConfig } from '@openatelier/plugin-demo-settings/shared';
import demoSettingsManifest from '@openatelier/plugin-demo-settings/plugin.json' with { type: 'json' };
import {
  clientIdSchema,
  defineCardType,
  defineComponent,
  defineModel,
  z,
  hostIdSchema,
  type Context,
  type PickOptions,
} from '@openatelier/sdk';
import { createFakeFileService, installTestPlugins } from '@openatelier/testkit';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { createStorageFaults } from './storage/test-storage.ts';
import { installTestHook } from './test-hook.ts';

const TALLY = 'openatelier.test/tally';
const HOST_ID = hostIdSchema.parse('host-test');
const HOME = '/data/tester';

const tallyModel = defineModel({
  type: TALLY,
  params: z.object({}),
  commands: {
    add: {
      input: z.object({ amount: z.number() }),
      output: z.void(),
      describe: '累加',
      visibility: 'internal',
      risk: 'safe',
    },
  },
  create(_ctx: Context, _params: Record<string, never>) {
    return {
      state: { total: 0 },
      commands: {
        add: ({ amount }, { getState, setState }) => setState({ total: getState().total + amount }),
      },
    };
  },
});

async function setUp() {
  const root = createClientRoot();
  const runtime = await startWorkbench({
    roster: new PluginRoster(),
    root,
    firstCanvas: { name: '画布 1', icon: 'square' },
    unreadableCanvas: { name: '读不出来的画布', icon: 'triangle-alert' },
    platform: createMemoryPage().platform,
    app: TEST_APP,
  });
  const tab = { title: () => '累加器', icon: () => 'calculator', isDirty: () => false };
  runtime.components.register(
    defineComponent({ model: tallyModel, views: { web: { platform: 'web' } }, tab }),
  );
  runtime.cardTypes.register(
    defineCardType({
      id: TALLY,
      title: '累加器',
      icon: 'calculator',
      color: 'blue',
      defaultSize: { w: 5, h: 5 },
      component: TALLY,
    }),
  );
  // 传输永远连不上：这里只看测试钩子把登记交给了 ctx.hosts。它顺带提供的 ctx.fs 隔开，根上的 ctx.fs 换成下面的假文件服务
  const hosts = new HostsService(root.isolate('fs'), {
    platform: {
      connect: () => ({ send: () => undefined, close: () => undefined }),
      afterDelay: () => () => undefined,
      now: () => 0,
    },
    identity: { clientId: clientIdSchema.parse('test-page'), kind: 'page', version: '0.0.0-test' },
  });
  const config = new ConfigService(root, {
    hosts,
    roster: runtime.roster,
    cache: { read: () => undefined, write: () => undefined },
  });
  const files = createFakeFileService({
    hostId: HOST_ID,
    home: HOME,
    entries: { [`${HOME}/Developer/liwa`]: 'dir' },
  });
  root.provide('fs', files.proxy);
  await installTestPlugins(runtime.installedPlugins, [
    { manifest: filePickerManifest, module: filePicker, role: 'builtin' },
  ]);
  // 示例设置页签插件跟测试构建里一样：装着、一开始停着
  await runtime.installedPlugins.install([
    {
      id: demoSettingsManifest.id,
      role: 'third-party',
      manifest: demoSettingsManifest,
      load: () => Promise.resolve(demoSettings),
      isDisabled: true,
    },
  ]);
  installTestHook(runtime, {
    logs: (type) => (type === 'error' ? ['某个错误'] : ['某个警告']),
    faults: createStorageFaults(),
    databaseName: 'openatelier-test-hook',
    hosts,
    filePicker: { pick: (options) => root.filePicker.pick(options) },
  });
  const hook = globalThis.openatelierTest;
  if (hook === undefined) {
    throw new Error('测试钩子没挂上');
  }
  return { runtime, hook, config };
}

afterEach(() => {
  globalThis.openatelierTest = undefined;
});

describe('测试钩子', () => {
  test('登记 host 走 ctx.hosts：登记了就列得出来，在连，标没标本机照登记的', async () => {
    const { hook } = await setUp();
    hook.hosts.add({ address: 'ws://127.0.0.1:1/ws', credential: 'c', isLocal: true });
    expect(hook.hosts.list()).toMatchObject([
      { address: 'ws://127.0.0.1:1/ws', state: 'connecting', isLocal: true },
    ]);
  });

  test('读图标栏和当前画布的状态，按名字调它们的命令', async () => {
    const { hook } = await setUp();
    expect(hook.canvasList().canvases).toHaveLength(1);
    await hook.dispatchCanvasList('createCanvas', { name: '画布 2', icon: 'code' });
    expect(hook.canvasList().canvases.map((canvas) => canvas.name)).toEqual(['画布 1', '画布 2']);
    await vi.waitFor(() => expect(hook.canvas()).toBeDefined());
    await hook.dispatchCanvas('scrollTo', { col: 3 });
    expect(hook.canvas()?.scrollCol).toBe(3);
  });

  test('用卡片类型新建卡片，读页签的内容、调页签模型的命令', async () => {
    const { hook } = await setUp();
    const { tabId } = await hook.createCard(TALLY, { col: 0, row: 0 });
    await vi.waitFor(() => expect(hook.tab(tabId)?.status).toBe('ready'));
    await hook.dispatchTab(tabId, 'add', { amount: 3 });
    expect(hook.tab(tabId)?.state).toEqual({ total: 3 });
    expect(hook.tab('tab_missing')).toBeUndefined();
    expect(hook.errors()).toEqual(['某个错误']);
    expect(hook.warnings()).toEqual(['某个警告']);
    expect(hook.storage.status()).toEqual({ mode: 'editing', problem: null });
  });

  test('页签没有能用的模型时报错；指定的画布不存在时用当前画布', async () => {
    const { hook } = await setUp();
    await expect(hook.dispatchTab('tab_missing', 'add', { amount: 1 })).rejects.toThrow(
      '没有能用的模型',
    );
    await expect(
      hook.dispatchCanvas('scrollTo', { col: 1 }, 'canvas_missing'),
    ).resolves.toBeUndefined();
    expect(hook.canvas('canvas_missing')?.scrollCol).toBe(1);
  });

  test('示例设置页签平时停着；启用就出现在「组件」里，停用就没了（需求 0106）', async () => {
    const { hook, runtime } = await setUp();
    expect(runtime.settingsTabs.list('component')).toEqual([]);
    expect(hook.plugins.list().map(({ id, state }) => ({ id, state }))).toEqual([
      { id: 'alice.demo-settings', state: 'disabled' },
      { id: 'openatelier.file-picker', state: 'running' },
    ]);
    await hook.plugins.setEnabled('alice.demo-settings', true);
    expect(runtime.settingsTabs.list('component').map((tab) => tab.id)).toEqual([
      'alice.demo-settings/layout-tab',
      'alice.demo-settings/nested-tab',
      'alice.demo-settings/single-tab',
    ]);
    await hook.plugins.setEnabled('alice.demo-settings', false);
    expect(runtime.settingsTabs.list('component')).toEqual([]);
  });

  test('filePicker.pick 起选择器；overlays.current 读它的状态，dispatch 调它的命令，确认时拿到路径', async () => {
    const { hook } = await setUp();
    const options: PickOptions = {
      hostId: HOST_ID,
      mode: 'directory',
      title: '添加项目',
      confirmLabel: '添加',
    };
    const pending = hook.filePicker.pick(options);
    await vi.waitFor(() =>
      expect(hook.overlays.current()).toMatchObject({
        id: 'openatelier.file-picker/picker',
        state: { listing: { path: HOME, status: 'complete' } },
      }),
    );
    await hook.overlays.dispatch('enter', { path: `${HOME}/Developer/liwa` });
    await vi.waitFor(() =>
      expect(hook.overlays.current()?.state).toMatchObject({ listing: { status: 'complete' } }),
    );
    await hook.overlays.dispatch('confirm', {});
    await expect(pending).resolves.toEqual({ hostId: HOST_ID, paths: [`${HOME}/Developer/liwa`] });
    expect(hook.overlays.current()).toBeUndefined();
  });

  test('取消时拿到 null；没有开着的弹层时 current 是 undefined，dispatch 报错', async () => {
    const { hook } = await setUp();
    expect(hook.overlays.current()).toBeUndefined();
    await expect(hook.overlays.dispatch('cancel', {})).rejects.toThrow('没有开着的弹层');
    const options: PickOptions = {
      hostId: HOST_ID,
      mode: 'file',
      title: '选文件',
      confirmLabel: '选',
    };
    const pending = hook.filePicker.pick(options);
    await vi.waitFor(() => expect(hook.overlays.current()).toBeDefined());
    await hook.overlays.dispatch('cancel', {});
    await expect(pending).resolves.toBeNull();
  });
});

test('示例开关只有保存配置的命令需要 privileged', async () => {
  const { runtime, hook } = await setUp();
  await hook.plugins.setEnabled('alice.demo-settings', true);
  expect(runtime.components.get('alice.demo-settings/single')?.model.commands['set']?.risk).toBe(
    'privileged',
  );
  for (const name of ['left', 'top', 'fragile']) {
    expect(runtime.components.get(`alice.demo-settings/${name}`)?.model.commands['set']?.risk).toBe(
      'safe',
    );
  }
});

test('示例设置写失败由模型记下，不留下未处理的 rejection', async () => {
  const { runtime, hook, config } = await setUp();
  await hook.plugins.setEnabled('alice.demo-settings', true);
  await runtime.settings.open('alice.demo-settings/single-tab');
  const card = runtime.settings.getState().columns[0]?.cards[0];
  if (card === undefined) {
    throw new Error('没有示例设置卡');
  }
  const content = runtime.settings.content(card.contentId);
  if (content?.status !== 'ready') {
    throw new Error('示例模型没建好');
  }
  await expect(content.model.dispatch('set', { isOn: true })).resolves.toBeUndefined();
  expect(content.model.getState()).toEqual({
    isOn: false,
    failure: '还没连上本机的后台，配置改不了',
  });
  expect(config.get(demoConfig)).toEqual({ isOn: false });
});
