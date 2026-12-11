// 测试钩子（需求 0106、0242）：端到端经它读写工作台的状态。用文件选择器的两条在 test-hook-file-picker.test.ts（文件选择器
// 在待改造名单里）
import * as settingsFixture from '@openatelier/plugin-test-settings';
import settingsFixtureManifest from '@openatelier/plugin-test-settings/plugin.json' with { type: 'json' };
import { config as fixtureConfig } from '@openatelier/plugin-test-cards/shared';
import { configContract, wireName } from '@openatelier/protocol';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { fixturePluginOf, setUpTestHook, TALLY } from './test-hook-testing.ts';

const LINKS = 'alice.test-cards/links';
const TEXT_KIND = 'alice.test-cards/text';
const WEB_KIND = 'alice.test-cards/web';
const CONFIG_UPDATE = wireName(configContract, 'update');

afterEach(() => {
  globalThis.openatelierTest = undefined;
});

describe('测试钩子', () => {
  test('登记 host 走 ctx.hosts：登记了就列得出来，在连，标没标本机照登记的', async () => {
    const { hook } = await setUpTestHook();
    hook.hosts.add({ address: 'ws://127.0.0.1:1/ws', credential: 'c', isLocal: false });
    expect(
      hook.hosts.list().find(({ address }) => address === 'ws://127.0.0.1:1/ws'),
    ).toMatchObject({ state: 'connecting', isLocal: false });
  });

  test('读画布列表和当前画布的状态，按名字调它们的命令', async () => {
    const { hook } = await setUpTestHook();
    expect(hook.canvasList().canvases).toHaveLength(1);
    await hook.dispatchCanvasList('createCanvas', { name: '画布 2', icon: 'code' });
    expect(hook.canvasList().canvases.map((canvas) => canvas.name)).toEqual(['画布 1', '画布 2']);
    await vi.waitFor(() => expect(hook.canvas()).toBeDefined());
    await hook.dispatchCanvas('setCamera', { camera: { x: 30, y: -10, zoom: 0.5 } });
    expect(hook.canvas()?.camera).toEqual({ x: 30, y: -10, zoom: 0.5 });
  });

  test('用卡片类型新建卡片，读页签的内容、调页签模型的命令', async () => {
    const { hook } = await setUpTestHook();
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
    const { hook } = await setUpTestHook();
    await expect(hook.dispatchTab('tab_missing', 'add', { amount: 1 })).rejects.toThrow(
      '没有能用的模型',
    );
    await expect(
      hook.dispatchCanvas('setCamera', { camera: { x: 1, y: 0, zoom: 1 } }, 'canvas_missing'),
    ).resolves.toBeUndefined();
    expect(hook.canvas('canvas_missing')?.camera).toMatchObject({ x: 1 });
  });

  test('jumpFeatures 读每种场景现在怎么跳、开到哪张卡：出厂一组的两种开进同一张（需求 0150）', async () => {
    const { hook } = await setUpTestHook();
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
});

test('夹具开关只有保存配置的命令需要 privileged', async () => {
  const { runtime } = await setUpTestHook([
    fixturePluginOf(settingsFixtureManifest, settingsFixture),
  ]);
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
  const { runtime, config, localHost } = await setUpTestHook();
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
  const setting = content.model.dispatch('set', { isOn: true });
  await vi.waitFor(() => expect(localHost.peer.requests(CONFIG_UPDATE)).toHaveLength(1));
  localHost.peer.reply(CONFIG_UPDATE, {
    error: { code: 'UNAVAILABLE', message: '写不进配置文件' },
  });
  await expect(setting).resolves.toBeUndefined();
  expect(content.model.getState()).toEqual({ isOn: false, failure: '写不进配置文件' });
  expect(config.get(fixtureConfig)).toEqual({ isOn: false });
});
