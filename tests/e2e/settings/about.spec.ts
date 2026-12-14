// 设置的「系统 › 关于」和「主机 › 概览」（需求 0288）：浏览器页面连测试 host。软件更新的各种状态（含没连上）、确认那一层、左栏的点
// 按门面的 view 画，在设置插件的单测里摆假状态核；这里核真页面上两页画出来、拷贝真的写进剪贴板、浏览器里装不了。
import { expect, test } from '@openatelier/testkit/e2e';
import { installClipboardProbe } from '../clipboard-page.ts';
import { WITHOUT_SCROLLING } from '../canvas-shell/workbench-page.ts';
import { setUpSettingsHost } from './settings-host.ts';
import { SettingsUnderTest } from './settings-page.ts';

test.use({ locale: 'zh-CN' });
setUpSettingsHost();
test.beforeEach(async ({ context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await installClipboardProbe(context);
});

const ABOUT = '关于';
const OVERVIEW = '概览';
// 左栏页名后面的点（蓝、黄），读屏不念
const NAV_DOT = '[data-badge-tone]';
const CHECK_BUTTON = '[data-update-action="check"]';

test('V17「系统 › 关于」：头上版本、通道、构建、许可证，拷贝版本信息；软件更新一节写本机 host 报的状态、浏览器里写只能在 Mac 客户端里装；不提醒时左栏没有点；「通用」不再有版本', async ({
  page,
}) => {
  const settings = new SettingsUnderTest(page);
  await settings.open();
  await expect(settings.navItem(ABOUT).locator(NAV_DOT)).toHaveCount(0);
  await settings.openPage(ABOUT);
  const about = settings.layer(ABOUT);
  await expect(about.getByText('Apache-2.0')).toBeVisible();
  const update = about.getByRole('region', { name: '软件更新' });
  // 测试 host 是开发版：报不查更新和原因
  await expect(update.getByText(/^不检查更新：/)).toBeVisible();
  await expect(update.locator(CHECK_BUTTON)).toBeVisible();
  await expect(update.getByText('只能在 Mac 客户端里装')).toBeVisible();
  expect(await settings.crumbTexts()).toEqual(['系统', ABOUT]);

  await about.getByRole('button', { name: '拷贝版本信息' }).click(WITHOUT_SCROLLING);
  await expect(page.locator('body')).toHaveAttribute(
    'data-clipboard-written',
    /^version: .+\nchannel: .+\nbuild: .+\nplugin-api: \d+\nplugin-api-host: \d+$/,
  );
  await expect(page.locator('body')).toHaveAttribute('data-clipboard-trusted-task', 'true');

  await settings.openPage('通用');
  await expect(settings.layer('通用').getByText('版本', { exact: true })).toHaveCount(0);
  await expect(settings.layer('通用').getByText('插件接口', { exact: true })).toHaveCount(0);
  expect(await settings.workbench.errors()).toEqual([]);
});

test('V41「主机 › 概览」：版本（本机那句 0303 删了）、跑着的后台、数据目录是 host 的数据目录，浏览器里没有「在访达中显示」；拷贝诊断信息；「去更新」开到「关于」', async ({
  page,
  testHost,
}) => {
  const settings = new SettingsUnderTest(page);
  await settings.open();
  await settings.openPage(OVERVIEW);
  const overview = settings.layer(OVERVIEW);
  // 主机那一节写本机 host 握手报的机器名（需求 0300），跑测试的机器各不一样
  const [hostCrumb] = await settings.crumbTexts();
  expect(hostCrumb).toMatch(/^主机 · \S/u);
  const hostName = hostCrumb?.replace('主机 · ', '') ?? '';
  expect(await settings.crumbTexts()).toEqual([hostCrumb, OVERVIEW]);
  await expect(overview.getByText('本机：后台跟客户端一起起停，不走网络')).toHaveCount(0);
  await expect(overview.getByText(/^版本 /)).toBeVisible();
  // 测试 host 上没有主机侧的系统插件
  await expect(overview.getByText('没有跑着的后台')).toBeVisible();
  await expect(overview.getByText(testHost.home, { exact: true })).toBeVisible();
  await expect(overview.getByRole('button', { name: '在访达中显示' })).toHaveCount(0);
  await expect(overview.getByText('重启后台（以后）')).toBeVisible();

  await overview.getByRole('button', { name: '拷贝诊断信息' }).click(WITHOUT_SCROLLING);
  await expect(page.locator('body')).toHaveAttribute(
    'data-clipboard-written',
    /^app: .+\nplugin-api: host .+\nindex: /,
  );
  await expect(page.locator('body')).toHaveAttribute('data-clipboard-trusted-task', 'true');
  // 机器名只在界面上写，拷出去的诊断信息里没有（需求 0300）
  expect(await page.locator('body').getAttribute('data-clipboard-written')).not.toContain(hostName);

  await overview.getByRole('button', { name: '去更新' }).click(WITHOUT_SCROLLING);
  await expect(settings.layer(ABOUT)).toBeVisible();
  await expect(settings.navItem(ABOUT)).toHaveAttribute('aria-current', 'page');
  expect(await settings.workbench.errors()).toEqual([]);
});
