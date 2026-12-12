// 内核的安全模式页（需求 0267）：测试 host 以安全模式起时先出它、只起系统插件；在页上停用、回到上一个版本都单独确认；界面插件
// 起不来时从提示的「恢复插件…」进、画布没得退时只剩它。页面像 Mac 客户端那样一起来就连着测试 host（需求 0266）
import {
  connectHost,
  plugLocalHost,
  startTestHost,
  WITHOUT_SCROLLING,
} from '@openatelier/testkit/e2e';
import {
  PLUGIN_SOURCES,
  uiRolePlugin,
  type HostProcess,
  type PlacedPluginRequest,
} from '@openatelier/testkit/node';
import { expect, test, type Page } from '@playwright/test';

const V1 = '0.1.0-beta';
const V2 = '0.2.0-beta';
/** 现打几个包、起 host、页面整页重载：一条用例要的时间。 */
const TEST_TIMEOUT_MS = 120_000;
const GREETER_V1: PlacedPluginRequest = { source: PLUGIN_SOURCES.greeterNew, version: V1 };
const GREETER = '悄悄说';
// greeter 往演示服务的口子里插：这台 host 上没有那个口子，安全模式下照实写起不来（一审 S3）
// 回到上一个版本用它：不依赖别的插件的口子，host 的确认卡上没有「装不上」
const TOGGLE = '配置开关夹具';
const TOGGLE_V1: PlacedPluginRequest = { source: PLUGIN_SOURCES.configToggle, version: V1 };
const TOGGLE_V2: PlacedPluginRequest = { ...TOGGLE_V1, version: V2 };

test.describe.configure({ timeout: TEST_TIMEOUT_MS });
// 断言按中文文案找：浏览器语言定成中文
test.use({ locale: 'zh-CN' });

async function withHost(
  options: Parameters<typeof startTestHost>[0],
  work: (host: HostProcess) => Promise<void>,
): Promise<void> {
  const host = await startTestHost(options);
  try {
    await work(host);
  } finally {
    await host.stop();
  }
}

function safeModePage(page: Page) {
  return page.getByRole('dialog', { name: '安全模式' });
}

test('以安全模式启动：先盖满出安全模式页，能跑的个人插件写「安全模式下没启动」、坏了的照实写；点「进画布」关上，这个窗口整页重载不再先出', async ({
  page,
}) => {
  await withHost({ isSafeMode: true, plugins: [TOGGLE_V1, GREETER_V1] }, async (host) => {
    await connectHost(page, host);
    const safeMode = safeModePage(page);
    await expect(safeMode.getByText('以安全模式启动：这次只起了系统插件')).toBeVisible();
    const row = safeMode.getByLabel(TOGGLE, { exact: true });
    await expect(row.getByText('安全模式下没启动')).toBeVisible();
    const broken = safeMode.getByLabel(GREETER, { exact: true });
    await expect(broken.getByText(/^起不来/u)).toBeVisible();
    await expect(safeMode.getByRole('button', { name: '先回画布' })).toHaveCount(0);
    await safeMode.getByRole('button', { name: '进画布' }).click(WITHOUT_SCROLLING);
    await expect(safeMode).toHaveCount(0);
    await page.reload();
    await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
    await expect(page.getByRole('region', { name: '画布' })).toBeVisible();
    await expect(safeMode).toHaveCount(0);
  });
});

test('停用要过内核的确认框、回到上一个版本要过 host 的确认卡：确认了状态写「重新载入后生效」，主按钮数改了几处', async ({
  page,
}) => {
  await withHost({ isSafeMode: true, plugins: [TOGGLE_V1, TOGGLE_V2] }, async (host) => {
    await connectHost(page, host);
    const safeMode = safeModePage(page);
    const row = safeMode.getByLabel(TOGGLE, { exact: true });
    await row.getByRole('button', { name: `回到 ${V1}` }).click(WITHOUT_SCROLLING);
    const card = safeMode.getByRole('group', { name: '确认这一步' });
    await expect(card.getByText(`「${TOGGLE}」回到 ${V1}`)).toBeVisible();
    await card.getByRole('button', { name: '确认' }).click(WITHOUT_SCROLLING);
    await expect(row.getByText('重新载入后生效')).toBeVisible();
    await expect(safeMode.getByRole('button', { name: '重新载入界面（1 处改动）' })).toBeVisible();
    await row.getByRole('button', { name: '停用' }).click(WITHOUT_SCROLLING);
    const confirm = page.getByRole('alertdialog', { name: `停用「${TOGGLE}」？` });
    await confirm.getByRole('button', { name: '确认' }).click(WITHOUT_SCROLLING);
    await expect(row.getByRole('button', { name: '启用' })).toBeVisible();
  });
});

test('设置起不来、没有可退的：提示里点「恢复插件…」，安全模式页浮在压暗的画布上，Esc 回画布', async ({
  page,
}) => {
  const plugins = [
    uiRolePlugin('canvas', V1),
    uiRolePlugin('settings', V2, { failsWhenQueryHas: '' }),
  ];
  await withHost({ plugins, shouldPlaceUiSystemPlugins: false }, async (host) => {
    await plugLocalHost(page.context(), host);
    await page.goto('/?fixtures=none');
    await page.getByRole('button', { name: '恢复插件…' }).click(WITHOUT_SCROLLING);
    const safeMode = safeModePage(page);
    await expect(
      safeMode.getByText('插件恢复：在这里停用插件、把插件回到上一个版本'),
    ).toBeVisible();
    await expect(safeMode.getByRole('button', { name: '先回画布' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(safeMode).toHaveCount(0);
  });
});

test('设置起不来（V5，需求 0269）：画布照常，齿轮没有小点；点齿轮、按 ⌘, 都开安全模式页', async ({
  page,
}) => {
  const plugins = [
    uiRolePlugin('canvas', V1),
    uiRolePlugin('settings', V2, { failsWhenQueryHas: '' }),
  ];
  await withHost({ plugins, shouldPlaceUiSystemPlugins: false }, async (host) => {
    await plugLocalHost(page.context(), host);
    await page.goto('/?fixtures=none');
    await expect(page.getByText('设置起不来，也没有可以换回的版本')).toBeVisible();
    await expect(page.getByText(`假画布 ${V1}`)).toBeAttached();
    const gear = page
      .getByRole('toolbar', { name: '浮岛' })
      .getByRole('button', { name: '设置', exact: true });
    await expect(gear.locator('[data-settings-badge]')).toHaveCount(0);
    const safeMode = safeModePage(page);
    await gear.click(WITHOUT_SCROLLING);
    await expect(safeMode).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(safeMode).toHaveCount(0);
    await page.keyboard.press('Meta+,');
    await expect(safeMode).toBeVisible();
  });
});

test('画布起不来、也没有可退的：窗口里只剩安全模式页，主按钮「重新载入界面」', async ({ page }) => {
  const plugins = [uiRolePlugin('canvas', V2, { failsWhenQueryHas: '' })];
  await withHost({ plugins, shouldPlaceUiSystemPlugins: false }, async (host) => {
    await plugLocalHost(page.context(), host);
    await page.goto('/?fixtures=none');
    const safeMode = safeModePage(page);
    await expect(safeMode.getByText('「画布」插件起不来，也没有可以换回的版本')).toBeVisible();
    await expect(safeMode.getByRole('button', { name: '重新载入界面' })).toBeVisible();
    await expect(safeMode.getByRole('button', { name: '先回画布' })).toHaveCount(0);
  });
});
