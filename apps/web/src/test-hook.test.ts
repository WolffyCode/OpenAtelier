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
import * as settingsFixture from '@openatelier/plugin-test-settings';
import * as cardFixture from '@openatelier/plugin-test-cards';
import cardsManifest from '@openatelier/plugin-test-cards/plugin.json' with { type: 'json' };
import { config as fixtureConfig } from '@openatelier/plugin-test-cards/shared';
import settingsFixtureManifest from '@openatelier/plugin-test-settings/plugin.json' with { type: 'json' };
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
import {
  createFakeFileService,
  createMemoryState,
  createRecordingClipboard,
  installTestPlugins,
} from '@openatelier/testkit';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { createStorageFaults } from './storage/test-storage.ts';
import { installTestHook } from './test-hook.ts';

const TALLY = 'openatelier.test/tally';
const LINKS = 'alice.test-cards/links';
const TEXT_KIND = 'alice.test-cards/text';
const WEB_KIND = 'alice.test-cards/web';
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

/** `isSettingsFixtureEnabled`：设置夹具插件装上就起着（页面自己的默认，不经 host）；不给就跟测试构建里一样一开始停着。 */
async function setUp(options: { readonly isSettingsFixtureEnabled?: boolean } = {}) {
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
  // 文件选择器还要插件状态和系统剪贴板：这里只看测试钩子，给内存里的就够
  root.provide('state', createMemoryState());
  root.provide('clipboard', createRecordingClipboard().clipboard);
  await installTestPlugins(runtime.installedPlugins, [
    { manifest: filePickerManifest, module: filePicker, role: 'builtin' },
  ]);
  await installTestPlugins(runtime.installedPlugins, [
    { manifest: cardsManifest, module: cardFixture },
  ]);
  // 设置夹具页签插件跟测试构建里一样：装着、一开始停着
  await runtime.installedPlugins.install([
    {
      id: settingsFixtureManifest.id,
      role: 'third-party',
      manifest: settingsFixtureManifest,
      load: () => Promise.resolve(settingsFixture),
      isDisabled: options.isSettingsFixtureEnabled !== true,
    },
  ]);
  installTestHook(runtime, {
    logs: (type) => (type === 'error' ? ['某个错误'] : ['某个警告']),
    faults: createStorageFaults(),
    databaseName: 'openatelier-test-hook',
    hosts,
    filePicker: { pick: (pickOptions) => root.filePicker.pick(pickOptions) },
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

  test('读画布列表和当前画布的状态，按名字调它们的命令', async () => {
    const { hook } = await setUp();
    expect(hook.canvasList().canvases).toHaveLength(1);
    await hook.dispatchCanvasList('createCanvas', { name: '画布 2', icon: 'code' });
    expect(hook.canvasList().canvases.map((canvas) => canvas.name)).toEqual(['画布 1', '画布 2']);
    await vi.waitFor(() => expect(hook.canvas()).toBeDefined());
    await hook.dispatchCanvas('setCamera', { camera: { x: 30, y: -10, zoom: 0.5 } });
    expect(hook.canvas()?.camera).toEqual({ x: 30, y: -10, zoom: 0.5 });
  });

  test('用卡片类型新建卡片，读页签的内容、调页签模型的命令', async () => {
    const { hook } = await setUp();
    const { tabId } = await hook.createCard(TALLY, { x: 12, y: 12 });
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
      hook.dispatchCanvas('setCamera', { camera: { x: 1, y: 0, zoom: 1 } }, 'canvas_missing'),
    ).resolves.toBeUndefined();
    expect(hook.canvas('canvas_missing')?.camera).toMatchObject({ x: 1 });
  });

  test('jumpFeatures 读每种场景现在怎么跳、开到哪张卡：出厂一组的两种开进同一张（需求 0150）', async () => {
    const { hook } = await setUp();
    const { tabId } = await hook.createCard(LINKS, { x: 12, y: 12 });
    await vi.waitFor(() => expect(hook.tab(tabId)?.status).toBe('ready'));
    const targetOf = (kind: string) =>
      hook.jumpFeatures()?.find((each) => each.tabId === tabId && each.kind === kind)?.targetCardId;
    expect(targetOf(TEXT_KIND)).toBeNull();
    await hook.dispatchTab(tabId, 'open', { kind: TEXT_KIND, title: 'README.md' });
    const opened = hook.canvas()?.cards.find((card) => card.tabs.every((tab) => tab.id !== tabId));
    expect(opened).toBeDefined();
    expect(targetOf(TEXT_KIND)).toBe(opened?.id);
    expect(targetOf(WEB_KIND)).toBe(opened?.id);
    expect(hook.jumpFeatures('canvas_missing')).toEqual(hook.jumpFeatures());
  });

  test('设置夹具页签平时停着，「组件」里是空的；钩子列出页面上的插件和状态（需求 0106）', async () => {
    const { hook, runtime } = await setUp();
    expect(runtime.settingsTabs.list('component')).toEqual([]);
    expect(hook.plugins.list().map(({ id, state }) => ({ id, state }))).toEqual([
      { id: 'alice.test-cards', state: 'running' },
      { id: 'alice.test-settings', state: 'disabled' },
      { id: 'openatelier.file-picker', state: 'running' },
    ]);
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

test('夹具开关只有保存配置的命令需要 privileged', async () => {
  const { runtime } = await setUp({ isSettingsFixtureEnabled: true });
  expect(runtime.components.get('alice.test-cards/config')?.model.commands['set']?.risk).toBe(
    'privileged',
  );
  for (const name of ['left', 'top', 'fragile']) {
    expect(runtime.components.get(`alice.test-settings/${name}`)?.model.commands['set']?.risk).toBe(
      'safe',
    );
  }
});

test('卡片夹具的配置写失败由模型记下，不留下未处理的 rejection', async () => {
  const { runtime, config } = await setUp();
  const canvasId = runtime.canvasList.getState().activeCanvasId;
  const canvas = canvasId === null ? undefined : runtime.canvas(canvasId);
  if (canvasId === null || canvas === undefined) {
    throw new Error('没有测试画布');
  }
  const created = await canvas.dispatch('createCard', {
    tab: { kind: 'content', component: 'alice.test-cards/config', params: {} },
    size: { w: 12, h: 8 },
    view: runtime.canvasView(canvasId),
  });
  await vi.waitFor(() => expect(runtime.tabContent(created.tabId)?.status).toBe('ready'));
  const content = runtime.tabContent(created.tabId);
  if (content?.status !== 'ready') {
    throw new Error('夹具模型没建好');
  }
  await expect(content.model.dispatch('set', { isOn: true })).resolves.toBeUndefined();
  expect(content.model.getState()).toEqual({
    isOn: false,
    failure: '还没连上本机的后台，配置改不了',
  });
  expect(config.get(fixtureConfig)).toEqual({ isOn: false });
});
