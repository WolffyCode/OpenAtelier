// 在设置里换界面系统插件的版本（需求 0269，验收 V8、V16）：真的设置插件，画布由假的界面系统插件担（0.1.0、0.2.0 两版都放进插件仓，
// 现在用 0.2.0）。在一个窗口的「界面插件」里把画布退回上一个版本：确认卡上写明会重新载入界面，确认的那个窗口整页重载一次、换上
// 0.1.0；同一台 host 上的另一个窗口不重载，只出提示带「重新载入界面」
import { connectHost, startTestHost, WITHOUT_SCROLLING } from '@openatelier/testkit/e2e';
import { UI_ROLE_LABELS, uiRolePlugin, type HostProcess } from '@openatelier/testkit/node';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { SettingsUnderTest } from './settings-page.ts';

const V1 = '0.1.0-beta';
const V2 = '0.2.0-beta';
/** 假画布在插件列表里的名字（夹具清单写的）。 */
const FAKE_CANVAS = '假界面系统插件';
/** 打包、起 host、整页重载：一条用例要的时间。 */
const TEST_TIMEOUT_MS = 180_000;
const NOT_RELOADED = 'openatelierNotReloaded';

test.describe.configure({ timeout: TEST_TIMEOUT_MS });
// 断言按中文文案找：浏览器语言定成中文
test.use({ locale: 'zh-CN' });

let host: HostProcess;

test.beforeEach(async () => {
  // 真的设置照整次运行打好的包放；画布两版都放，后放的 0.2.0 是现在用的、0.1.0 是上一个
  host = await startTestHost({ plugins: [uiRolePlugin('canvas', V1), uiRolePlugin('canvas', V2)] });
});

test.afterEach(async () => {
  await host.stop();
});

function canvasRoot(page: Page, version: string): Locator {
  return page.getByText(`${UI_ROLE_LABELS.canvas} ${version}`);
}

// 记一下这一页：整页重载以后就没了
async function markPage(page: Page): Promise<void> {
  await page.evaluate((name) => Reflect.set(globalThis, name, true), NOT_RELOADED);
}

function isSamePage(page: Page): Promise<boolean> {
  return page.evaluate((name) => Reflect.get(globalThis, name) === true, NOT_RELOADED);
}

async function openPluginDetail(page: Page, name: string): Promise<Locator> {
  const settings = new SettingsUnderTest(page);
  await settings.gearButton.click(WITHOUT_SCROLLING);
  await settings.openPage('界面插件');
  const card = settings.layer('界面插件').getByRole('button', { name, exact: true });
  await card.evaluate((element) => element.scrollIntoView({ block: 'center' }));
  await card.click(WITHOUT_SCROLLING);
  return settings.layer(name);
}

test('V16、V8：在设置里把画布退回上一个版本：确认卡写明会重新载入界面，这个窗口重载一次换上旧版；另一个窗口只出提示', async ({
  page,
  context,
}) => {
  await connectHost(page, host);
  await expect(canvasRoot(page, V2)).toBeAttached();
  const other = await context.newPage();
  await connectHost(other, host);
  await expect(canvasRoot(other, V2)).toBeAttached();
  await markPage(other);
  await page.bringToFront();

  const detail = await openPluginDetail(page, FAKE_CANVAS);
  await detail.getByRole('button', { name: `回到上一个版本 ${V1}` }).click(WITHOUT_SCROLLING);
  const step = new SettingsUnderTest(page).region;
  await expect(step.getByText('确认后会重新载入界面')).toBeVisible();
  await markPage(page);
  await step.getByRole('button', { name: '回到上一个版本', exact: true }).click(WITHOUT_SCROLLING);

  // 这个窗口：整页重载一次，起来的是 0.1.0
  await expect.poll(() => isSamePage(page).catch(() => false)).toBe(false);
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await expect(canvasRoot(page, V1)).toBeAttached();

  // 另一个窗口：不重载，还是 0.2.0，提示带「重新载入界面」
  await expect(other.getByText('画布有了新版本，重新载入界面后生效')).toBeVisible();
  await expect(other.getByRole('button', { name: '重新载入界面' })).toBeVisible();
  expect(await isSamePage(other)).toBe(true);
  await expect(canvasRoot(other, V2)).toBeAttached();
  // 不热换，也不两版同时跑：旧版没在另一个窗口里起起来
  await expect(canvasRoot(other, V1)).toHaveCount(0);
});
