// 「插件」页签的组件测试：真的加载器和假本机 host 接真的模型，把列表和详情画出来核对（需求 0111）
import '@openatelier/ui/theme.css';
import type { Locale } from '@openatelier/sdk';
import {
  createMemoryConfig,
  createRecordingOpen,
  createTestInstalledPlugins,
  createTestModel,
  testHostReport,
  testManifestOf,
} from '@openatelier/testkit';
import { SettingsNextProvider } from '@openatelier/ui';
import { act } from 'react';
import { describe, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { pluginDetailModel, pluginsListModel } from '../models/plugins.ts';
import { PluginDetailView } from './plugin-detail-view.tsx';
import { PluginsListView } from './plugins-view.tsx';
import { mountView, viewProps } from './view-testing.tsx';

const BOARD = 'alice.board';
const DETAIL_KIND = 'openatelier.settings/plugin-detail';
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
  const config = createMemoryConfig();
  const services = {
    installedPlugins: plugins.installedPlugins,
    hosts: plugins.hosts,
    app: plugins.app,
    config,
    open,
  };
  return { plugins, requests, services, config };
}

async function showList(options: { readonly isSafeMode?: boolean } = {}, locale?: Locale) {
  const set = await setUp(options);
  const model = await createTestModel(pluginsListModel, {}, set.services);
  mountView(<PluginsListView {...viewProps(model)} />, { locale });
  return { ...set, model };
}

async function showDetail(
  id: string,
  locale?: Locale,
  options: { readonly isSafeMode?: boolean } = {},
) {
  const set = await setUp(options);
  const model = await createTestModel(pluginDetailModel, { id }, set.services);
  mountView(<PluginDetailView {...viewProps(model)} />, { locale });
  return { ...set, model };
}

// 右边开着的详情是看板的：选中的是它那一行
function isTarget(target: unknown): boolean {
  return typeof target === 'object' && target !== null && Reflect.get(target, 'id') === BOARD;
}

const boxShadowOf = (element: Element): string => getComputedStyle(element).boxShadow;

// 提示条的描边是「令牌色 32% 混透明」，这里用同样的写法算出这个令牌在这一页上的样子
function ringOf(token: string): string {
  const probe = document.body.appendChild(document.createElement('i'));
  probe.style.boxShadow = `inset 0 0 0 1px color-mix(in srgb, var(${token}) 32%, transparent)`;
  const value = getComputedStyle(probe).boxShadow;
  probe.remove();
  return value;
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

  test('系统插件没有开关，写「锁定」；第三方的开关显示配置里的值：写了停用就是关的，状态写已停用', async () => {
    const { plugins, config } = await showList();
    await expect.element(page.getByText('锁定')).toBeVisible();
    expect(page.getByRole('switch').elements()).toHaveLength(3);
    await expect.element(switchOf(BOARD_NAME)).toHaveAttribute('aria-checked', 'true');
    act(() => config.write('plugins', { plugins: { [BOARD]: { enabled: false } } }));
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

  test('没成功：卡顶写是哪个插件、为什么，用字典里的话，不原样搬 host 回的话', async () => {
    const { plugins } = await showList();
    await userEvent.click(switchOf(BOARD_NAME));
    await vi.waitFor(() => expect(plugins.peer.requests('plugins.setEnabled')).toHaveLength(1));
    plugins.peer.reply('plugins.setEnabled', { error: { code: 'CONFLICT', message: '先别停' } });
    await expect
      .element(page.getByRole('alert').getByText(`「${BOARD_NAME}」没成功：系统插件不能停用。`))
      .toBeVisible();
    expect(page.getByText('先别停').elements()).toHaveLength(0);
  });

  test('没成功的原因在英文界面也是英文：host 回的中文不冒出来', async () => {
    const { plugins } = await showList({}, 'en');
    await userEvent.click(page.getByRole('switch', { name: `Turn “${BOARD_NAME}” on or off` }));
    await vi.waitFor(() => expect(plugins.peer.requests('plugins.setEnabled')).toHaveLength(1));
    plugins.peer.reply('plugins.setEnabled', {
      error: { code: 'NOT_FOUND', message: '这台 host 上没有插件 alice.board' },
    });
    await expect
      .element(
        page
          .getByRole('alert')
          .getByText(`“${BOARD_NAME}” didn’t work: The host doesn’t have this plugin.`),
      )
      .toBeVisible();
    expect(page.getByText('这台 host 上没有插件').elements()).toHaveLength(0);
  });

  test('安全模式：卡顶说开关的改动下次正常启动后生效；第三方的开关点得动，显示配置里的值', async () => {
    const { plugins, config } = await showList({ isSafeMode: true });
    act(() => plugins.report([testHostReport(BOARD, 'safe-mode')]));
    await expect
      .element(
        page
          .getByRole('alert')
          .getByText('安全模式：第三方插件没有启动，开关的改动下次正常启动后生效'),
      )
      .toBeVisible();
    await expect.element(switchOf(BOARD_NAME)).toBeEnabled();
    await expect.element(switchOf(BOARD_NAME)).toHaveAttribute('aria-checked', 'true');
    await expect.element(page.getByText('安全模式', { exact: true })).toBeVisible();
    act(() => config.write('plugins', { plugins: { [BOARD]: { enabled: false } } }));
    await expect.element(switchOf(BOARD_NAME)).toHaveAttribute('aria-checked', 'false');
    await userEvent.click(switchOf(BOARD_NAME));
    await vi.waitFor(() => expect(plugins.peer.requests('plugins.setEnabled')).toHaveLength(1));
    expect(plugins.peer.requests('plugins.setEnabled')[0]).toMatchObject({
      input: { id: BOARD, enabled: true },
    });
  });

  test('不兼容的插件：开关显示配置里的值，不是按状态推；点了改配置，状态还是不兼容', async () => {
    const { plugins, config } = await showList();
    await expect.element(switchOf('未来的插件')).toHaveAttribute('aria-checked', 'true');
    await userEvent.click(switchOf('未来的插件'));
    await vi.waitFor(() => expect(plugins.peer.requests('plugins.setEnabled')).toHaveLength(1));
    expect(plugins.peer.requests('plugins.setEnabled')[0]).toMatchObject({
      input: { id: FUTURE, enabled: false },
    });
    act(() => config.write('plugins', { plugins: { [FUTURE]: { enabled: false } } }));
    await expect.element(switchOf('未来的插件')).toHaveAttribute('aria-checked', 'false');
    await expect.element(page.getByText('不兼容', { exact: true })).toBeVisible();
  });

  test('host 断线：卡顶说没连上、开关都灰着，列表还是断开前最后的状态', async () => {
    const { plugins } = await showList();
    expect(page.getByText('没连上本机 host').elements()).toHaveLength(0);
    act(() => plugins.peer.socket().drop());
    await expect
      .element(page.getByRole('alert').getByText(/^没连上本机 host，开关暂时不能用/))
      .toBeVisible();
    await expect.element(switchOf(BOARD_NAME)).toBeDisabled();
    await expect.element(page.getByText('运行中').first()).toBeVisible();
  });

  test('host 不管的插件（页面独有的）：开关灰着，不让点出「没有这个插件」', async () => {
    const { plugins } = await showList();
    await plugins.install([
      {
        manifest: { ...testManifestOf('alice.solo', []), name: '独有的' },
        module: { inject: ['self'], apply: () => undefined },
      },
    ]);
    await expect.element(switchOf('独有的')).toBeDisabled();
    await expect.element(switchOf(BOARD_NAME)).toBeEnabled();
  });

  test('点一行：往右开它的详情', async () => {
    const { requests } = await showList();
    await userEvent.click(page.getByRole('button', { name: new RegExp(`^${BOARD_NAME}`) }));
    expect(requests).toEqual([
      { kind: 'openatelier.settings/plugin-detail', target: { id: BOARD } },
    ]);
  });

  test.each(['constructor', 'toString'])(
    'host 报的状态叫 %s：当成不认识的，不把原型上的函数当成颜色的类名',
    async (state) => {
      const { plugins } = await showList();
      act(() => plugins.report([testHostReport('bob.odd', state)]));
      const label = page.getByText(`未知（${state}）`);
      await expect.element(label).toBeVisible();
      expect(label.element().className).not.toMatch(/function|Object|native/);
    },
  );

  test('选中的那一行底色铺满整行：状态和开关也在里面，跟悬停的底色一致', async () => {
    const set = await setUp();
    const model = await createTestModel(pluginsListModel, {}, set.services);
    mountView(
      <SettingsNextProvider isOpenNext={(kind, target) => kind === DETAIL_KIND && isTarget(target)}>
        <PluginsListView {...viewProps(model)} />
      </SettingsNextProvider>,
    );
    const switchElement = switchOf(BOARD_NAME);
    await expect.element(switchElement).toBeVisible();
    const row = switchElement.element().closest('[class*="row"]');
    if (row === null) {
      throw new Error('找不到开关所在的那一行');
    }
    const probe = document.body.appendChild(document.createElement('i'));
    probe.style.backgroundColor = 'var(--oa-current-item)';
    const current = getComputedStyle(probe).backgroundColor;
    probe.remove();
    expect(getComputedStyle(row).backgroundColor).toBe(current);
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
      .element(
        page.getByText(
          'Safe mode: third-party plugins are not running. Switch changes take effect after the next normal start.',
        ),
      )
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
    const { plugins, config } = await showDetail(BOARD);
    act(() => config.write('plugins', { plugins: { [BOARD]: { enabled: false } } }));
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

  test('失败的提示是红的（危险色令牌）', async () => {
    await showDetail(BROKEN);
    expect(boxShadowOf(page.getByRole('alert').first().element())).toBe(ringOf('--oa-danger'));
  });

  test('不兼容的提示是橙的（提醒色令牌）：跟失败一眼分得出', async () => {
    await showDetail(FUTURE);
    expect(boxShadowOf(page.getByRole('alert').first().element())).toBe(ringOf('--oa-warning'));
  });

  test('等服务但没有记下是哪个：也写一句没有记下原因，不让提示只剩标题', async () => {
    const { plugins } = await showDetail(BOARD);
    act(() => plugins.report([testHostReport(BOARD, 'waiting')]));
    const alert = page.getByRole('alert');
    await expect.element(alert.getByText('还在等它要的服务。')).toBeVisible();
    await expect.element(alert.getByText('没有记下原因。')).toBeVisible();
  });

  test('安全模式下的第三方插件：按钮按配置里的值写「停用」或「启用」，点了改配置；重新加载灰着，旁边写为什么', async () => {
    const { plugins, config } = await showDetail(BOARD, undefined, { isSafeMode: true });
    act(() => plugins.report([testHostReport(BOARD, 'safe-mode')]));
    await expect.element(page.getByRole('button', { name: '停用' })).toBeEnabled();
    await expect.element(page.getByRole('button', { name: '重新加载' })).toBeDisabled();
    await expect
      .element(page.getByText('安全模式下第三方插件不启动', { exact: true }))
      .toBeVisible();
    act(() => config.write('plugins', { plugins: { [BOARD]: { enabled: false } } }));
    await expect.element(page.getByRole('button', { name: '启用' })).toBeEnabled();
    await userEvent.click(page.getByRole('button', { name: '启用' }));
    await vi.waitFor(() => expect(plugins.peer.requests('plugins.setEnabled')).toHaveLength(1));
    expect(plugins.peer.requests('plugins.setEnabled')[0]).toMatchObject({
      input: { id: BOARD, enabled: true },
    });
  });

  test.each([
    ['disabled', '已停用，启用后才能重新加载'],
    ['safe-mode', '安全模式下第三方插件不启动'],
    ['incompatible', '跟这个版本的软件不兼容，重新加载没有用'],
    ['not-installed', '插件没装上，重新加载没有用，原因见上面的提示'],
  ] as const)('重新加载灰掉的原因 %s：按钮旁写「%s」', async (block, note) => {
    const { plugins, config } = await showDetail(BOARD);
    if (block === 'disabled') {
      act(() => config.write('plugins', { plugins: { [BOARD]: { enabled: false } } }));
    } else if (block === 'not-installed') {
      act(() => plugins.report([{ ...testHostReport(BOARD, 'failed'), failures: 0 }]));
    } else {
      act(() => plugins.report([testHostReport(BOARD, block)]));
    }
    await expect.element(page.getByRole('button', { name: '重新加载' })).toBeDisabled();
    await expect.element(page.getByText(note, { exact: true })).toBeVisible();
  });

  test('重新加载灰掉的原因在英文界面也是英文', async () => {
    const { plugins } = await showDetail(BOARD, 'en');
    act(() => plugins.report([testHostReport(BOARD, 'incompatible')]));
    await expect
      .element(
        page.getByText('Not compatible with this version of the app; reloading won’t help.', {
          exact: true,
        }),
      )
      .toBeVisible();
  });

  test('跑起来以后失败的（失败次数大于 0）：重新加载亮着，点了让 host 重起', async () => {
    const { plugins } = await showDetail(BROKEN);
    const button = page.getByRole('button', { name: '重新加载' });
    await expect.element(button).toBeEnabled();
    await userEvent.click(button);
    await vi.waitFor(() => expect(plugins.peer.requests('plugins.reload')).toHaveLength(1));
    expect(plugins.peer.requests('plugins.reload')[0]).toMatchObject({ input: { id: BROKEN } });
  });

  test('重新加载被 host 回 CONFLICT（兜底）：写「没能重新加载」，不借用停用那句', async () => {
    const { plugins } = await showDetail(BROKEN);
    await userEvent.click(page.getByRole('button', { name: '重新加载' }));
    await vi.waitFor(() => expect(plugins.peer.requests('plugins.reload')).toHaveLength(1));
    plugins.peer.reply('plugins.reload', { error: { code: 'CONFLICT', message: '停用着' } });
    await expect
      .element(page.getByRole('alert').getByText('没能重新加载：现在不能重新加载这个插件。'))
      .toBeVisible();
    expect(page.getByText('系统插件不能停用').elements()).toHaveLength(0);
  });

  test('重新加载没成功，英文界面：Couldn’t reload: …', async () => {
    const { plugins } = await showDetail(BROKEN, 'en');
    await userEvent.click(page.getByRole('button', { name: 'Reload' }));
    await vi.waitFor(() => expect(plugins.peer.requests('plugins.reload')).toHaveLength(1));
    plugins.peer.reply('plugins.reload', { error: { code: 'CONFLICT', message: '停用着' } });
    await expect
      .element(
        page
          .getByRole('alert')
          .getByText('Couldn’t reload: This plugin can’t be reloaded right now.'),
      )
      .toBeVisible();
  });

  test('这个插件没有了：写一句', async () => {
    await showDetail('bob.nobody');
    await expect.element(page.getByRole('heading', { name: '这个插件现在没有了' })).toBeVisible();
  });
});
