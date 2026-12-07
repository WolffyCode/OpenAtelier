// 「插件」页签的组件测试：真的加载器和假本机 host 接真的模型，把列表和详情画出来核对（需求 0111）
import '@openatelier/ui/theme.css';
import type { Locale } from '@openatelier/sdk';
import {
  createRecordingOpen,
  createTestInstalledPlugins,
  createTestModel,
  testHostReport,
  testManifestOf,
} from '@openatelier/testkit';
import { act } from 'react';
import { describe, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { pluginDetailModel, pluginsListModel } from '../models/plugins.ts';
import { PluginDetailView } from './plugin-detail-view.tsx';
import { PluginsListView } from './plugins-view.tsx';
import { mountView, viewProps } from './view-testing.tsx';

const BOARD = 'alice.board';
const ENGINE = 'openatelier.engine';
const BROKEN = 'alice.broken';
const FUTURE = 'alice.future';
const BOARD_NAME = '看板';
// 页面装一个看板插件；本机 host 报看板、只有后台半的引擎、一个后台起不来的、一个要的接口级别比本机高的
async function setUp(options: { readonly isSafeMode?: boolean } = {}) {
  const plugins = createTestInstalledPlugins(options);
  await plugins.install([
    {
      manifest: {
        ...testManifestOf(BOARD, ['alice.board/board']),
        name: BOARD_NAME,
        icon: 'kanban',
      },
      module: { inject: ['self'], apply: () => undefined },
    },
  ]);
  plugins.report([
    testHostReport(BOARD, 'running'),
    { ...testHostReport(ENGINE, 'running', 'system'), name: '引擎', hasClient: false },
    {
      ...testHostReport(BROKEN, 'failed'),
      name: '坏插件',
      failures: 3,
      diagnostics: [{ code: 'apply-failed', params: { message: '后台起不来' } }],
    },
    {
      ...testHostReport(FUTURE, 'incompatible'),
      name: '未来的插件',
      diagnostics: [{ code: 'api-too-new', params: { required: 4, available: 1 } }],
    },
  ]);
  const { open, requests } = createRecordingOpen();
  const services = {
    installedPlugins: plugins.installedPlugins,
    hosts: plugins.hosts,
    app: plugins.app,
    open,
  };
  return { plugins, requests, services };
}

async function showList(options: { readonly isSafeMode?: boolean } = {}, locale?: Locale) {
  const set = await setUp(options);
  const model = await createTestModel(pluginsListModel, {}, set.services);
  mountView(<PluginsListView {...viewProps(model)} />, locale);
  return { ...set, model };
}

async function showDetail(id: string, locale?: Locale) {
  const set = await setUp();
  const model = await createTestModel(pluginDetailModel, { id }, set.services);
  mountView(<PluginDetailView {...viewProps(model)} />, locale);
  return { ...set, model };
}

const switchOf = (name: string) => page.getByRole('switch', { name: `启用或停用「${name}」` });

describe('「已安装」列表', () => {
  test('每个插件一行：名字、版本号和通道小标、角色、状态；卡顶写个数和软件版本', async () => {
    await showList();
    await expect.element(page.getByRole('heading', { name: '已安装' })).toBeVisible();
    await expect.element(page.getByText('4 个 · 软件 0.0.0-alpha+test')).toBeVisible();
    await expect.element(page.getByText(BOARD_NAME, { exact: true })).toBeVisible();
    await expect.element(page.getByText('0.0.0', { exact: true }).first()).toBeVisible();
    await expect.element(page.getByText('alpha', { exact: true }).first()).toBeVisible();
    await expect.element(page.getByText('第三方').first()).toBeVisible();
    await expect.element(page.getByText('系统', { exact: true })).toBeVisible();
    await expect.element(page.getByText('运行中').first()).toBeVisible();
    await expect.element(page.getByText('失败', { exact: true })).toBeVisible();
    await expect.element(page.getByText('不兼容', { exact: true })).toBeVisible();
  });

  test('系统插件没有开关，写「锁定」；第三方的开关跟着状态：停用后是关的', async () => {
    const { plugins } = await showList();
    await expect.element(page.getByText('锁定')).toBeVisible();
    expect(page.getByRole('switch').elements()).toHaveLength(3);
    await expect.element(switchOf(BOARD_NAME)).toHaveAttribute('aria-checked', 'true');
    act(() => plugins.report([testHostReport(BOARD, 'disabled')]));
    await expect.element(switchOf(BOARD_NAME)).toHaveAttribute('aria-checked', 'false');
    await expect.element(page.getByText('已停用', { exact: true })).toBeVisible();
  });

  test('点开关：经本机 host 的 plugins.setEnabled，不自己改状态', async () => {
    const { plugins } = await showList();
    await userEvent.click(switchOf(BOARD_NAME));
    await vi.waitFor(() => expect(plugins.peer.requests('plugins.setEnabled')).toHaveLength(1));
    expect(plugins.peer.requests('plugins.setEnabled')[0]).toMatchObject({
      input: { id: BOARD, enabled: false },
    });
    await expect.element(switchOf(BOARD_NAME)).toHaveAttribute('aria-checked', 'true');
  });

  test('没成功：卡顶写是哪个插件、host 回的原因', async () => {
    const { plugins } = await showList();
    await userEvent.click(switchOf(BOARD_NAME));
    await vi.waitFor(() => expect(plugins.peer.requests('plugins.setEnabled')).toHaveLength(1));
    plugins.peer.reply('plugins.setEnabled', { error: { code: 'CONFLICT', message: '先别停' } });
    await expect
      .element(page.getByRole('alert').getByText(`「${BOARD_NAME}」没成功：先别停`))
      .toBeVisible();
  });

  test('安全模式：卡顶有提示，第三方的开关灰着', async () => {
    const { plugins } = await showList({ isSafeMode: true });
    act(() => plugins.report([testHostReport(BOARD, 'safe-mode')]));
    await expect
      .element(page.getByRole('alert').getByText('安全模式：第三方插件没有启动'))
      .toBeVisible();
    await expect.element(switchOf(BOARD_NAME)).toBeDisabled();
    await expect.element(page.getByText('安全模式', { exact: true })).toBeVisible();
  });

  test('点一行：往右开它的详情', async () => {
    const { requests } = await showList();
    await userEvent.click(page.getByRole('button', { name: new RegExp(`^${BOARD_NAME}`) }));
    expect(requests).toEqual([
      { kind: 'openatelier.settings/plugin-detail', target: { id: BOARD } },
    ]);
  });

  test('不认识的状态、角色显示「未知（值）」，不当成系统插件', async () => {
    const { plugins } = await showList();
    act(() => plugins.report([{ ...testHostReport('bob.odd', 'upgrading'), role: 'partner' }]));
    await expect.element(page.getByText('未知（upgrading）')).toBeVisible();
    await expect.element(page.getByText('未知（partner）')).toBeVisible();
  });

  test('英文界面：文案走字典', async () => {
    await showList({ isSafeMode: true }, 'en');
    await expect.element(page.getByRole('heading', { name: 'Installed' })).toBeVisible();
    await expect
      .element(page.getByText('Safe mode: third-party plugins are not running'))
      .toBeVisible();
    await expect.element(page.getByText('Locked')).toBeVisible();
  });
});

describe('插件的详情卡', () => {
  test('版本、接口级别、会加的东西、用到的服务、来源；没有数据的行不画', async () => {
    await showDetail(BOARD);
    await expect.element(page.getByRole('heading', { name: BOARD_NAME })).toBeVisible();
    await expect.element(page.getByText(BOARD, { exact: true })).toBeVisible();
    await expect.element(page.getByText('版本', { exact: true })).toBeVisible();
    await expect.element(page.getByText('要第 1 级，本机第 1 级')).toBeVisible();
    await expect.element(page.getByText('组件 1')).toBeVisible();
    await expect.element(page.getByText('读插件自己的 id 和版本')).toBeVisible();
    await expect.element(page.getByText('本地', { exact: true })).toBeVisible();
    expect(page.getByText('出厂版本').elements()).toHaveLength(0);
  });

  test('只有后台半的插件：没有接口级别和会加的东西，来源写出厂', async () => {
    await showDetail(ENGINE);
    await expect.element(page.getByText('出厂', { exact: true })).toBeVisible();
    expect(page.getByText('插件接口', { exact: true }).elements()).toHaveLength(0);
    expect(page.getByText('会加的东西').elements()).toHaveLength(0);
    expect(page.getByRole('button', { name: '停用' }).elements()).toHaveLength(0);
  });

  test('失败：顶上写原因、连续失败几次、不再自动重试', async () => {
    await showDetail(BROKEN);
    const alert = page.getByRole('alert');
    await expect.element(alert.getByText('起不来：后台起不来')).toBeVisible();
    await expect.element(alert.getByText('已经连续失败 3 次。')).toBeVisible();
    await expect
      .element(alert.getByText('本次运行不再自动重试，点「重新加载」再试。'))
      .toBeVisible();
  });

  test('不兼容：顶上写要第几级、本机第几级', async () => {
    await showDetail(FUTURE);
    await expect
      .element(
        page.getByRole('alert').getByText('要第 4 级，本机第 1 级。更新软件以后会自动用上。'),
      )
      .toBeVisible();
  });

  test('停用着：顶上说已停用，按钮是「启用」，重新加载灰着', async () => {
    const { plugins } = await showDetail(BOARD);
    act(() => plugins.report([testHostReport(BOARD, 'disabled')]));
    await expect.element(page.getByRole('alert').getByText(/已停用。/)).toBeVisible();
    await expect.element(page.getByRole('button', { name: '启用' })).toBeEnabled();
    await expect.element(page.getByRole('button', { name: '重新加载' })).toBeDisabled();
  });

  test('两边的状态不一样：多写一行前端和 host 各自的状态', async () => {
    const { plugins } = await showDetail(BOARD);
    act(() => plugins.report([testHostReport(BOARD, 'failed')]));
    await expect.element(page.getByText('前端：运行中 · host：失败')).toBeVisible();
  });

  test('点停用、重新加载：经本机 host', async () => {
    const { plugins } = await showDetail(BOARD);
    await userEvent.click(page.getByRole('button', { name: '停用' }));
    await vi.waitFor(() => expect(plugins.peer.requests('plugins.setEnabled')).toHaveLength(1));
    plugins.peer.reply('plugins.setEnabled', { output: {} });
    await userEvent.click(page.getByRole('button', { name: '重新加载' }));
    await vi.waitFor(() => expect(plugins.peer.requests('plugins.reload')).toHaveLength(1));
  });

  test('这个插件没有了：写一句', async () => {
    await showDetail('bob.nobody');
    await expect.element(page.getByRole('heading', { name: '这个插件现在没有了' })).toBeVisible();
  });
});
