// 设置「插件」页签：已安装（需求 0111）。接真 host 进程（读真实出厂清单，加示例第三方插件和两个有问题的），数据目录是
// 临时的；页面上开关、手改 config/plugins.json、安全模式，都经 host 报回来的状态
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import type { HostProcess } from '@openatelier/testkit/node';
import { CARDS, WITHOUT_SCROLLING, WorkbenchPage } from '../canvas-shell/workbench-page.ts';
import { connectHost } from '@openatelier/testkit/e2e';
import { HOST_START_TIMEOUT_MS } from '../file-picker/picker-page.ts';
import { readConfigFile } from './config-files.ts';
import {
  BROKEN_PLUGIN,
  TEST_CARDS_PLUGIN,
  disablePluginsInFile,
  expectPluginState,
  FUTURE_PLUGIN,
  PLUGIN_STATE_WAIT,
  startPluginsHost,
} from './plugins-host.ts';
import { openConnectedSettings, SettingsUnderTest } from './settings-page.ts';

test.use({ locale: 'zh-CN' });

const OPEN_SETTINGS_KEY = 'Meta+,';
const NOTE_RECT = { x: 0, y: 0, w: 388, h: 308 };
const LIST_MIN_WIDTH = 380;
// 版本号里 + 后面的提交号是 8 位十六进制
const COMMIT_PATTERN = /[0-9a-f]{8}/;
// 软件版本号按 Git 历史算，每合进一个改到软件的提交就涨，所以只看三段号的样子，不写死哪一版
const APP_VERSION_CORE = String.raw`\d+\.\d+\.\d+`;

let host: HostProcess;

test.beforeEach(async () => {
  test.setTimeout(HOST_START_TIMEOUT_MS * 2);
  host = await startPluginsHost();
});

test.afterEach(async () => {
  await host.stop();
});

/** 接上 host、打开设置的「插件」页签，返回已安装那张卡。 */
async function openPluginsTab(
  page: Page,
  startedHost: HostProcess = host,
): Promise<{ settings: SettingsUnderTest; list: Locator }> {
  const settings = await openConnectedSettings(page, startedHost);
  await settings.selectTab('插件');
  const list = settings.card('已安装');
  await expect(list).toBeVisible();
  return { settings, list };
}

// 点这个按钮开详情；名字后面跟着版本号，所以「对话」不会匹配到「对话内容显示」
function nameButton(list: Locator, name: string): Locator {
  return list.getByRole('button', { name: new RegExp(`^${name}\\s+\\d`) });
}

/** 列表里的一行：名字的按钮、状态和开关都在里面。 */
function rowOf(list: Locator, name: string): Locator {
  return nameButton(list, name).locator('xpath=..');
}

function switchOf(list: Locator, name: string): Locator {
  return list.getByRole('switch', { name: `启用或停用「${name}」`, exact: true });
}

test('已安装：页面装着的和只有后台半的各一行，版本号加通道小标、角色、状态', async ({ page }) => {
  const { settings, list } = await openPluginsTab(page);
  // 一行要放名字、版本、角色、状态和开关，列表卡不能窄成导航那一档
  expect((await settings.workbench.boxOf(list)).width).toBeGreaterThanOrEqual(LIST_MIN_WIDTH);
  await expect(
    list.getByText(new RegExp(String.raw`^\d+ 个 · 软件 ${APP_VERSION_CORE}-alpha`)),
  ).toBeVisible();
  for (const name of ['agent对话框', '目录树', '文件选择器', '对话内容显示', '假对话']) {
    await expect(nameButton(list, name)).toBeVisible();
  }
  const card = nameButton(list, '卡片契约夹具');
  await expect(card).toContainText('0.0.0');
  await expect(card).toContainText('alpha');
  await expect(card).toContainText('第三方');
  await expect(nameButton(list, '假对话')).toContainText('系统');
  // 设置的系统页签在壳子里，不是插件（需求 0235）
  await expect(nameButton(list, '设置')).toHaveCount(0);
  await expect(nameButton(list, '目录树')).toContainText('自带');
  await expect(list.getByText('运行中').first()).toBeVisible();
});

test('系统插件没有开关，写「锁定」；第三方和自带的都有开关', async ({ page }) => {
  const { list } = await openPluginsTab(page);
  await expect(switchOf(list, '假对话')).toHaveCount(0);
  await expect(list.getByText('锁定')).toHaveCount(1);
  await expect(switchOf(list, '卡片契约夹具')).toBeEnabled();
  await expect(switchOf(list, '目录树')).toBeEnabled();
});

test('点开关关掉卡片契约夹具插件：写进 config/plugins.json，画布上它的卡写「需要插件…（已停用）」；打开开关卡恢复', async ({
  page,
}) => {
  await connectHost(page, host);
  const workbench = new WorkbenchPage(page);
  const note = await workbench.placeCard(CARDS.note, NOTE_RECT);
  const settings = new SettingsUnderTest(page);
  await settings.gearButton.click(WITHOUT_SCROLLING);
  await settings.selectTab('插件');
  const list = settings.card('已安装');
  await expect(switchOf(list, '卡片契约夹具')).toHaveAttribute('aria-checked', 'true');

  await switchOf(list, '卡片契约夹具').click(WITHOUT_SCROLLING);
  await expect(switchOf(list, '卡片契约夹具')).toHaveAttribute(
    'aria-checked',
    'false',
    PLUGIN_STATE_WAIT,
  );
  await expect(list.getByText('已停用')).toBeVisible();
  await expectPluginState(page, TEST_CARDS_PLUGIN, 'disabled');
  expect(await readConfigFile(host, 'plugins')).toMatchObject({
    plugins: { [TEST_CARDS_PLUGIN]: { enabled: false } },
  });

  await page.keyboard.press(OPEN_SETTINGS_KEY);
  await expect(workbench.card(note.cardId).getByRole('alert')).toContainText(
    '需要插件「卡片契约夹具」（已停用）',
  );

  await page.keyboard.press(OPEN_SETTINGS_KEY);
  await settings.selectTab('插件');
  await switchOf(settings.card('已安装'), '卡片契约夹具').click(WITHOUT_SCROLLING);
  await expectPluginState(page, TEST_CARDS_PLUGIN, 'running');
  await page.keyboard.press(OPEN_SETTINGS_KEY);
  await expect(workbench.card(note.cardId).getByRole('textbox', { name: '便签' })).toBeVisible();
});

test('手改 config/plugins.json 停用、再改回：列表跟着变', async ({ page }) => {
  const { list } = await openPluginsTab(page);
  await disablePluginsInFile(host, [TEST_CARDS_PLUGIN]);
  await expect(switchOf(list, '卡片契约夹具')).toHaveAttribute(
    'aria-checked',
    'false',
    PLUGIN_STATE_WAIT,
  );
  await disablePluginsInFile(host, []);
  await expect(switchOf(list, '卡片契约夹具')).toHaveAttribute(
    'aria-checked',
    'true',
    PLUGIN_STATE_WAIT,
  );
});

test('详情：版本、接口级别、会加的东西、用到的服务、来源；点停用按钮停用', async ({ page }) => {
  const { settings, list } = await openPluginsTab(page);
  await nameButton(list, '卡片契约夹具').click(WITHOUT_SCROLLING);
  const detail = settings.card('卡片契约夹具');
  await expect(detail).toBeVisible();
  await expect(detail.getByText(TEST_CARDS_PLUGIN, { exact: true })).toBeVisible();
  await expect(detail.getByText('要第 1 级，本机第 1 级')).toBeVisible();
  await expect(detail.getByText('组件', { exact: false }).first()).toBeVisible();
  await expect(detail.getByText('本地', { exact: true })).toBeVisible();
  await expect(detail.getByText('出厂版本')).toHaveCount(0);

  await detail.getByRole('button', { name: '停用' }).click(WITHOUT_SCROLLING);
  await expectPluginState(page, TEST_CARDS_PLUGIN, 'disabled');
  await expect(detail.getByRole('button', { name: '启用' })).toBeVisible();
  await expect(detail.getByRole('alert')).toContainText('已停用');
});

test('后台半起不来的插件：列表里是失败，详情顶上写原因，连着失败 3 次写明不再自动重试；别的照常', async ({
  page,
}) => {
  const { settings, list } = await openPluginsTab(page);
  await expect(rowOf(list, '坏插件')).toContainText('失败');
  await expect(rowOf(list, '卡片契约夹具')).toContainText('运行中');
  await nameButton(list, '坏插件').click(WITHOUT_SCROLLING);
  const alert = settings.card('坏插件').getByRole('alert');
  await expect(alert).toContainText(`起不来：${BROKEN_PLUGIN.message}`);
  await expect(alert).toContainText('已经连续失败 3 次。', PLUGIN_STATE_WAIT);
  await expect(alert).toContainText('本次运行不再自动重试');
});

test('要的插件接口级别比本机高：列表里是不兼容，详情顶上写要第几级、本机第几级', async ({
  page,
}) => {
  const { settings, list } = await openPluginsTab(page);
  await expect(rowOf(list, '未来的插件')).toContainText('不兼容');
  await nameButton(list, '未来的插件').click(WITHOUT_SCROLLING);
  await expect(settings.card('未来的插件').getByRole('alert')).toContainText(
    '要第 2 级，本机第 1 级。更新软件以后会自动用上。',
  );
});

test('不兼容的插件：开关显示配置里的值（没写是开着），点了只改配置，状态还是不兼容；再点写回启用', async ({
  page,
}) => {
  const { list } = await openPluginsTab(page);
  const future = switchOf(list, '未来的插件');
  await expect(future).toHaveAttribute('aria-checked', 'true');
  await future.click(WITHOUT_SCROLLING);
  await expect(future).toHaveAttribute('aria-checked', 'false', PLUGIN_STATE_WAIT);
  expect(await readConfigFile(host, 'plugins')).toMatchObject({
    plugins: { [FUTURE_PLUGIN]: { enabled: false } },
  });
  await expect(rowOf(list, '未来的插件')).toContainText('不兼容');
  await future.click(WITHOUT_SCROLLING);
  await expect(future).toHaveAttribute('aria-checked', 'true', PLUGIN_STATE_WAIT);
  expect(await readConfigFile(host, 'plugins')).toMatchObject({
    plugins: { [FUTURE_PLUGIN]: { enabled: true } },
  });
  await expect(rowOf(list, '未来的插件')).toContainText('不兼容');
});

test('重新加载：不兼容的灰着并写原因；跑起来以后失败的亮着，点了让 host 重起、不报没成功', async ({
  page,
}) => {
  const { settings, list } = await openPluginsTab(page);
  await nameButton(list, '未来的插件').click(WITHOUT_SCROLLING);
  const future = settings.card('未来的插件');
  await expect(future.getByRole('button', { name: '重新加载' })).toBeDisabled();
  await expect(future.getByText('跟这个版本的软件不兼容，重新加载没有用')).toBeVisible();

  await nameButton(list, '坏插件').click(WITHOUT_SCROLLING);
  const broken = settings.card('坏插件');
  await expect(broken.getByText('已经连续失败 3 次。')).toBeVisible(PLUGIN_STATE_WAIT);
  const reload = broken.getByRole('button', { name: '重新加载' });
  await expect(reload).toBeEnabled();
  await reload.click(WITHOUT_SCROLLING);
  await expect(broken.getByText('没能重新加载', { exact: false })).toHaveCount(0);
  await expect(reload).toBeEnabled();
});

test('「通用」的「关于」：软件版本和通道小标、插件接口级别、构建的提交号', async ({ page }) => {
  const settings = await openConnectedSettings(page, host);
  const about = settings.card('通用');
  await expect(about.getByText('关于')).toBeVisible();
  const version = about.locator('[data-settings-row]').filter({ hasText: '现在装着的是哪一版' });
  await expect(version).toContainText(new RegExp(APP_VERSION_CORE));
  await expect(version).toContainText('alpha');
  await expect(about.getByText('第 1 级，还认第 1 级起的插件')).toBeVisible();
  const build = about
    .locator('[data-settings-row]')
    .filter({ hasText: '这一版是从哪个提交构建的' });
  await expect(build).toContainText(COMMIT_PATTERN);
});

test.describe('安全模式', () => {
  let safeHost: HostProcess;

  test.beforeEach(async () => {
    test.setTimeout(HOST_START_TIMEOUT_MS * 2);
    safeHost = await startPluginsHost({ isSafeMode: true });
  });

  test.afterEach(async () => {
    await safeHost.stop();
  });

  test('列表顶上写第三方插件没有启动、开关的改动下次正常启动后生效；第三方的状态是安全模式，开关点得动；出厂插件照常', async ({
    page,
  }) => {
    const { list } = await openPluginsTab(page, safeHost);
    await expect(list.getByRole('alert')).toContainText(
      '安全模式：第三方插件没有启动，开关的改动下次正常启动后生效',
    );
    await expect(rowOf(list, '卡片契约夹具')).toContainText('安全模式');
    await expect(switchOf(list, '卡片契约夹具')).toBeEnabled();
    await expect(switchOf(list, '卡片契约夹具')).toHaveAttribute('aria-checked', 'true');
    await expect(rowOf(list, '目录树')).toContainText('运行中');
    await expectPluginState(page, TEST_CARDS_PLUGIN, 'safe-mode');
  });

  test('安全模式下停掉一个第三方插件：改的是配置，这次运行里还是安全模式；换成正常模式、同一个数据目录起 host，它是已停用', async ({
    page,
  }) => {
    const home = await mkdtemp(join(tmpdir(), 'oa-plugins-safe-'));
    const hosts: HostProcess[] = [];
    try {
      const safe = await startPluginsHost({ isSafeMode: true, home });
      hosts.push(safe);
      const { list } = await openPluginsTab(page, safe);
      await switchOf(list, '卡片契约夹具').click(WITHOUT_SCROLLING);
      await expect(switchOf(list, '卡片契约夹具')).toHaveAttribute(
        'aria-checked',
        'false',
        PLUGIN_STATE_WAIT,
      );
      await expect(rowOf(list, '卡片契约夹具')).toContainText('安全模式');
      expect(await readConfigFile(safe, 'plugins')).toMatchObject({
        plugins: { [TEST_CARDS_PLUGIN]: { enabled: false } },
      });
      await safe.stop();

      const normal = await startPluginsHost({ home });
      hosts.push(normal);
      const { list: restarted } = await openPluginsTab(page, normal);
      await expect(rowOf(restarted, '卡片契约夹具')).toContainText('已停用');
      await expect(switchOf(restarted, '卡片契约夹具')).toHaveAttribute('aria-checked', 'false');
    } finally {
      await Promise.all(hosts.map((started) => started.stop()));
      await rm(home, { recursive: true, force: true });
    }
  });
});
