import {
  createRecordingOpen,
  createTestInstalledPlugins,
  createTestModel,
  testHostReport,
  testManifestOf,
} from '@openatelier/testkit';
import { describe, expect, test, vi } from 'vitest';
import {
  PLUGIN_DETAIL_KIND,
  pluginDetailModel,
  pluginSearchItems,
  pluginsListModel,
} from './plugins.ts';

const BOARD = 'alice.board';
const ENGINE = 'openatelier.engine';

function engineReport(overrides: Partial<ReturnType<typeof testHostReport>> = {}) {
  return {
    ...testHostReport(ENGINE, 'running', 'system'),
    hasClient: false,
    hasHost: true,
    ...overrides,
  };
}

// 页面装一个看板插件，假本机 host 报看板和只有后台半的引擎
async function setUp(options: { readonly isSafeMode?: boolean } = {}) {
  const plugins = createTestInstalledPlugins(options);
  await plugins.install([
    {
      manifest: testManifestOf(BOARD, ['alice.board/board']),
      module: { inject: [], apply: () => undefined },
    },
  ]);
  plugins.report([testHostReport(BOARD, 'running'), engineReport()]);
  const { open, requests } = createRecordingOpen();
  const services = {
    installedPlugins: plugins.installedPlugins,
    hosts: plugins.hosts,
    app: plugins.app,
    open,
  };
  return { plugins, requests, services };
}

describe('「已安装」列表（需求 0111）', () => {
  test('页面装着的和只有 host 报的各一行；带软件的版本和通道、是不是安全模式', async () => {
    const { services } = await setUp();
    const model = await createTestModel(pluginsListModel, {}, services);
    expect(model.getState()).toMatchObject({
      appVersion: '0.0.0-alpha+test',
      appChannel: 'alpha',
      isSafeMode: false,
      failure: null,
    });
    expect(model.getState().rows.map((row) => row.id)).toEqual([BOARD, ENGINE]);
    expect(model.getState().rows[0]).toMatchObject({ isOn: true, canToggle: true });
    expect(model.getState().rows[1]).toMatchObject({ isLocked: true, canToggle: false });
  });

  test('本机 host 是安全模式起的：状态里写着，第三方的开关点不了', async () => {
    const { services, plugins } = await setUp({ isSafeMode: true });
    plugins.report([testHostReport(BOARD, 'safe-mode')]);
    const model = await createTestModel(pluginsListModel, {}, services);
    expect(model.getState().isSafeMode).toBe(true);
    expect(model.getState().rows[0]).toMatchObject({ state: 'safe-mode', canToggle: false });
  });

  test('host 报的状态变了，行跟着变；卡收掉就不再听', async () => {
    const { services, plugins } = await setUp();
    const model = await createTestModel(pluginsListModel, {}, services);
    plugins.report([testHostReport(BOARD, 'disabled')]);
    expect(model.getState().rows[0]).toMatchObject({ state: 'disabled', isOn: false });
    await model.dispose();
    const last = model.getState();
    plugins.report([testHostReport(BOARD, 'running')]);
    expect(model.getState()).toBe(last);
  });

  test('点一行：在右边打开这个插件的详情', async () => {
    const { services, requests } = await setUp();
    const model = await createTestModel(pluginsListModel, {}, services);
    await model.dispatch('open', { id: BOARD });
    expect(requests).toEqual([{ kind: PLUGIN_DETAIL_KIND, target: { id: BOARD } }]);
  });

  test('点开关：经本机 host 的 plugins.setEnabled，成功不改行，行等 host 推回来的状态', async () => {
    const { services, plugins } = await setUp();
    const model = await createTestModel(pluginsListModel, {}, services);
    const done = model.dispatch('setEnabled', { id: BOARD, isEnabled: false });
    await vi.waitFor(() => expect(plugins.peer.requests('plugins.setEnabled')).toHaveLength(1));
    expect(plugins.peer.requests('plugins.setEnabled')[0]).toMatchObject({
      input: { id: BOARD, enabled: false },
    });
    plugins.peer.reply('plugins.setEnabled', { output: {} });
    await done;
    expect(model.getState().failure).toBeNull();
    expect(model.getState().rows[0]).toMatchObject({ state: 'running', isOn: true });
  });

  test('没改成：说出是哪个插件、host 回的原因；下一次成功就没了', async () => {
    const { services, plugins } = await setUp();
    const model = await createTestModel(pluginsListModel, {}, services);
    const refused = model.dispatch('setEnabled', { id: ENGINE, isEnabled: false });
    await vi.waitFor(() => expect(plugins.peer.requests('plugins.setEnabled')).toHaveLength(1));
    plugins.peer.reply('plugins.setEnabled', {
      error: { code: 'CONFLICT', message: '系统插件不能停用' },
    });
    await refused;
    expect(model.getState().failure).toEqual({ name: ENGINE, reason: '系统插件不能停用' });
    const accepted = model.dispatch('setEnabled', { id: BOARD, isEnabled: false });
    await vi.waitFor(() => expect(plugins.peer.requests('plugins.setEnabled')).toHaveLength(1));
    plugins.peer.reply('plugins.setEnabled', { output: {} });
    await accepted;
    expect(model.getState().failure).toBeNull();
  });

  test('每个插件都能按名字搜到，点了开到它的详情', async () => {
    const { plugins } = await setUp();
    expect(pluginSearchItems(plugins.installedPlugins.list())).toEqual([
      { title: BOARD, path: [{ kind: PLUGIN_DETAIL_KIND, target: { id: BOARD } }] },
      { title: ENGINE, path: [{ kind: PLUGIN_DETAIL_KIND, target: { id: ENGINE } }] },
    ]);
  });
});

describe('插件的详情卡（需求 0111）', () => {
  test('按 id 取这个插件的详情：页面装着的有接口级别，只有后台半的没有', async () => {
    const { services } = await setUp();
    const board = await createTestModel(pluginDetailModel, { id: BOARD }, services);
    expect(board.getState().detail).toMatchObject({
      id: BOARD,
      requiredApi: 1,
      appApi: 1,
      source: 'local',
    });
    const engine = await createTestModel(pluginDetailModel, { id: ENGINE }, services);
    expect(engine.getState().detail).toMatchObject({ id: ENGINE, source: 'bundled' });
    expect(engine.getState().detail?.requiredApi).toBeUndefined();
  });

  test('没有这个插件：详情是 null；以后装上了就有', async () => {
    const { services, plugins } = await setUp();
    const model = await createTestModel(pluginDetailModel, { id: 'bob.later' }, services);
    expect(model.getState().detail).toBeNull();
    plugins.report([testHostReport('bob.later', 'running')]);
    expect(model.getState().detail).toMatchObject({ id: 'bob.later' });
  });

  test('失败时顶上写原因：host 报的失败次数和诊断', async () => {
    const { services, plugins } = await setUp();
    plugins.report([
      {
        ...testHostReport('alice.broken', 'failed'),
        failures: 3,
        diagnostics: [{ code: 'apply-failed', params: { message: '后台起不来' } }],
      },
    ]);
    const model = await createTestModel(pluginDetailModel, { id: 'alice.broken' }, services);
    expect(model.getState().detail?.alerts).toEqual([
      {
        kind: 'failed',
        reasons: [{ code: 'apply-failed', params: { message: '后台起不来' } }],
        failures: 3,
      },
    ]);
  });

  test('重新加载：让 host 重起后台半；host 拒了就把原因放进状态', async () => {
    const { services, plugins } = await setUp();
    const model = await createTestModel(pluginDetailModel, { id: BOARD }, services);
    const reloading = model.dispatch('reload', {});
    await vi.waitFor(() => expect(plugins.peer.requests('plugins.reload')).toHaveLength(1));
    plugins.peer.reply('plugins.reload', {
      error: { code: 'CONFLICT', message: '先启用它' },
    });
    await reloading;
    expect(model.getState().failure).toEqual({ name: BOARD, reason: '先启用它' });
  });

  test('停用：经本机 host 的 plugins.setEnabled', async () => {
    const { services, plugins } = await setUp();
    const model = await createTestModel(pluginDetailModel, { id: BOARD }, services);
    const disabling = model.dispatch('setEnabled', { isEnabled: false });
    await vi.waitFor(() => expect(plugins.peer.requests('plugins.setEnabled')).toHaveLength(1));
    plugins.peer.reply('plugins.setEnabled', { output: {} });
    await disabling;
    expect(model.getState().failure).toBeNull();
  });

  test('开着哪个插件的详情，用它的 id 认：同一个插件再点是同一张卡', async () => {
    const { services } = await setUp();
    const model = await createTestModel(pluginDetailModel, { id: BOARD }, services);
    expect(pluginDetailModel.identity?.(model.getState())).toEqual({ id: BOARD });
  });
});
