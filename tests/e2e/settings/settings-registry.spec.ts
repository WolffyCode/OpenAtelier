// 设置的注册机制和新框架（需求 0270）：夹具 test-settings-page 是第三方插件，清单里往组件组开一页（挂一个子页、插两节）、往主机组
// 开一页。它现打成包放进测试 host 的插件仓，页面照真的路从 host 取它的前端部分：数这个窗口 import 了几次它的 page.js，就知道它
// 什么时候被叫醒
import { connectHost, expect, startTestHost, test } from '@openatelier/testkit/e2e';
import { PLUGIN_SOURCES } from '@openatelier/testkit/node';
import type { Page } from '@playwright/test';
import { WITHOUT_SCROLLING } from '../canvas-shell/workbench-page.ts';
import { recordPageFileImports } from '../plugins/page-file-imports.ts';
import { openPluginControl } from '../plugins/plugin-control.ts';
import { routeHostSocket } from './host-socket.ts';
import { openConnectedSettings, SettingsUnderTest } from './settings-page.ts';

const FIXTURE = 'alice.test-settings-page';
const FIXTURE_PAGE_FILE = `**/plugins/${FIXTURE}/**/page.js`;
const NOTES = '夹具笔记';
const SYNC = '夹具同步';
const HOST_PAGE = '夹具主机页';
const NOTES_CONTENTS = ['夹具笔记的内容', '夹具第一节的内容', '夹具第二节的内容'];
const KEYS = { back: 'Meta+[', search: 'Meta+f', settings: 'Meta+,' };
// 鼠标的「后退」侧键（MouseEvent.button）
const BACK_BUTTON = 3;
// 双指往右滑：攒够 110 像素松手就回上一层，一下滑 150
const SWIPE_RIGHT_DELTA_X = -150;
// 断开以后页面按退避重连，退几次就要等几秒
const RECONNECT_WAIT = { timeout: 30_000 };
/** 现打夹具包、起 host：一条用例要的时间。 */
const TEST_TIMEOUT_MS = 120_000;

test.use({ locale: 'zh-CN', testHostPlugins: [PLUGIN_SOURCES.settingsPage] });
test.describe.configure({ timeout: TEST_TIMEOUT_MS });

/** 开到夹具那一页的子页：左栏点页，再点第一层底下那一行。 */
async function openSync(settings: SettingsUnderTest): Promise<void> {
  await settings.openPage(NOTES);
  await settings.openNext(SYNC);
}

/** 在设置上按一下鼠标的「后退」侧键。 */
async function pressMouseBack(settings: SettingsUnderTest): Promise<void> {
  const init = { button: BACK_BUTTON, bubbles: true };
  await settings.shownLayer.dispatchEvent('mousedown', init);
  await settings.shownLayer.dispatchEvent('mouseup', init);
}

/** 指针放在露着的那一层上，双指往右滑一下。 */
async function swipeRight(page: Page, settings: SettingsUnderTest): Promise<void> {
  const box = await settings.shownLayer.boundingBox();
  if (box === null) {
    throw new Error('露着的那一层没有框');
  }
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(SWIPE_RIGHT_DELTA_X, 0);
}

test('V15：插件清单里的三种位置都出来，节按 order 排；点开那一页才叫醒插件；主机组的页拿到本机 host 的 id', async ({
  page,
  testHost,
}) => {
  const imports = recordPageFileImports(page, FIXTURE);
  const settings = await openConnectedSettings(page, testHost);
  await expect(settings.group('组件').getByText(NOTES, { exact: true })).toBeVisible();
  await expect(settings.group('主机').getByText(HOST_PAGE, { exact: true })).toBeVisible();
  await expect(settings.group('组件')).not.toContainText('还没有组件的设置');
  await settings.openOverview('组件');
  await expect(settings.overview.getByRole('button')).toHaveText([NOTES]);
  expect(imports()).toBe(0);

  await settings.openPage(NOTES);
  // 页自己的内容在上，插进来的两节照 order（第一节 10、第二节 20）排，跟 id 的先后反着
  await expect(settings.layer(NOTES).getByRole('region')).toHaveText(NOTES_CONTENTS);
  // 一审 S1：三份内容按内容长高、挨着排，不平分这一层的高度
  const frameHeights = await settings
    .layer(NOTES)
    .locator('[data-card-inner]')
    .evaluateAll((frames) => frames.map((frame) => frame.getBoundingClientRect().height));
  const layerHeight = (await settings.layer(NOTES).boundingBox())?.height ?? 0;
  expect(Math.max(...frameHeights)).toBeLessThan(layerHeight / NOTES_CONTENTS.length);
  await expect(settings.breadcrumb).toContainText('跟这台设备走');
  expect(imports()).toBe(1);
  await settings.openNext(SYNC);
  await expect(settings.layer(SYNC)).toContainText('夹具同步的内容');
  expect(await settings.crumbTexts()).toEqual(['组件', NOTES, SYNC]);

  await settings.openPage(HOST_PAGE);
  await expect(settings.layer(HOST_PAGE).getByLabel('主机编号')).toHaveText(testHost.hostId);
  await expect(settings.breadcrumb).toContainText('跟主机走');
  // 主机那一节写本机 host 握手报的机器名（需求 0300），跑测试的机器各不一样
  expect(await settings.crumbTexts()).toEqual([expect.stringMatching(/^主机 · \S/u), HOST_PAGE]);
  expect(imports()).toBe(1);
  expect(await settings.workbench.errors()).toEqual([]);
});

test('V15：停用、卸载夹具，它的页跟着撤；正看着时退回这一组的总览页、说一句；启用回来又出来', async ({
  page,
  testHost,
}) => {
  const control = await openPluginControl(testHost);
  try {
    const settings = await openConnectedSettings(page, testHost);
    await settings.openPage(NOTES);
    await control.call('setEnabled', { id: FIXTURE, enabled: false });
    await expect(settings.overview.getByRole('status')).toHaveText(
      `「${NOTES}」的设置已经撤掉：提供它的插件停用或卸载了。`,
    );
    await expect(settings.groupButton('组件')).toHaveAttribute('aria-current', 'page');
    await expect(settings.navItem(NOTES)).toHaveCount(0);
    await expect(settings.navItem(HOST_PAGE)).toHaveCount(0);
    await expect(settings.group('组件')).toContainText('还没有组件的设置');

    await control.call('setEnabled', { id: FIXTURE, enabled: true });
    await settings.openPage(HOST_PAGE);
    await control.uninstalled(FIXTURE);
    await expect(settings.overview.getByRole('status')).toContainText(
      `「${HOST_PAGE}」的设置已经撤掉`,
    );
    await expect(settings.groupButton('主机')).toHaveAttribute('aria-current', 'page');
    await expect(settings.navItem(NOTES)).toHaveCount(0);
  } finally {
    control.close();
  }
});

test('V15：以安全模式起的 host 上，第三方插件的页都不出，清单里的搜索项也搜不到（「界面插件」里照样列着它）', async ({
  page,
}) => {
  const host = await startTestHost({ isSafeMode: true, plugins: [PLUGIN_SOURCES.settingsPage] });
  try {
    await connectHost(page, host);
    const safeMode = page.getByRole('dialog', { name: '安全模式' });
    await safeMode.getByRole('button', { name: '进画布' }).click(WITHOUT_SCROLLING);
    await expect(safeMode).toHaveCount(0);
    const settings = new SettingsUnderTest(page);
    await settings.gearButton.click(WITHOUT_SCROLLING);
    await expect(settings.region).toBeVisible();
    await expect(settings.group('组件')).toContainText('还没有组件的设置');
    await expect(settings.navItem(HOST_PAGE)).toHaveCount(0);
    await expect(settings.navItem('界面插件')).toBeVisible();
    await settings.workbench.fillWithoutScrolling(settings.searchBox, '夹具笔记字号');
    await expect(settings.results.getByRole('status')).toContainText('没有找到「夹具笔记字号」');
  } finally {
    await host.stop();
  }
});

test('V13：目录条一次一层，点前面一节回到那层、焦点落回点进去的那一行；⌘[、侧键、双指往右滑都回上一层', async ({
  page,
  testHost,
}) => {
  const settings = await openConnectedSettings(page, testHost);
  await openSync(settings);
  await settings.crumb(NOTES).click(WITHOUT_SCROLLING);
  await expect(settings.layer(NOTES)).toBeVisible();
  await expect(settings.layer(NOTES).getByRole('button', { name: SYNC })).toBeFocused();
  expect(await settings.crumbTexts()).toEqual(['组件', NOTES]);

  await settings.openNext(SYNC);
  await page.keyboard.press(KEYS.back);
  await expect(settings.layer(NOTES)).toBeVisible();
  await page.keyboard.press(KEYS.back);
  await expect(settings.overview).toBeVisible();
  // 在总览页按 ⌘[：没有更外面的了，目录条晃一下
  await page.keyboard.press(KEYS.back);
  await expect(settings.breadcrumb).toHaveAttribute('data-shake-count', '1');

  await openSync(settings);
  await pressMouseBack(settings);
  await expect(settings.layer(NOTES)).toBeVisible();
  await pressMouseBack(settings);
  await expect(settings.overview).toBeVisible();

  await openSync(settings);
  await swipeRight(page, settings);
  await expect(settings.layer(NOTES)).toBeVisible();
  expect(await settings.workbench.errors()).toEqual([]);
});

test('V13：Esc 从里往外退（上一层 → 组的总览页 → 关上设置）；⌘, 在哪一层都回画布，再打开还在原来那一层；点左栏的子页一次排好整条路', async ({
  page,
  testHost,
}) => {
  const settings = await openConnectedSettings(page, testHost);
  await openSync(settings);
  await page.keyboard.press(KEYS.settings);
  await expect(settings.region).toHaveCount(0);
  await page.keyboard.press(KEYS.settings);
  await expect(settings.layer(SYNC)).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(settings.layer(NOTES)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(settings.overview).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(settings.region).toHaveCount(0);

  await page.keyboard.press(KEYS.settings);
  await settings
    .group('组件')
    .getByRole('button', { name: `展开「${NOTES}」` })
    .click(WITHOUT_SCROLLING);
  await settings.navItem(SYNC).click(WITHOUT_SCROLLING);
  await expect(settings.layer(SYNC)).toBeVisible();
  expect(await settings.crumbTexts()).toEqual(['组件', NOTES, SYNC]);
  await expect(settings.navItem(SYNC)).toHaveAttribute('aria-current', 'page');
});

test('V14：搜得到插件清单里写的项，这时插件还没被叫醒；点结果开到它那一页，交给它是哪一项', async ({
  page,
  testHost,
}) => {
  const imports = recordPageFileImports(page, FIXTURE);
  const settings = await openConnectedSettings(page, testHost);
  await page.keyboard.press(KEYS.search);
  await expect(settings.searchBox).toBeFocused();
  // 按关键词搜：清单里「夹具笔记字号」的关键词是「字体大小」
  await page.keyboard.type('字体大小');
  const hit = settings.results.getByRole('button').filter({ hasText: '夹具笔记字号' });
  await expect(hit).toContainText(NOTES);
  await expect(settings.breadcrumb).toContainText('搜索「字体大小」');
  await expect(settings.navItem(NOTES)).toHaveAttribute('data-dimmed', 'false');
  expect(imports()).toBe(0);

  await page.keyboard.press('Enter');
  await expect(settings.layer(NOTES)).toBeVisible();
  await expect(settings.searchBox).toHaveValue('');
  await expect(settings.layer(NOTES).getByLabel('搜到的项')).toHaveText('font');
  expect(imports()).toBe(1);
});

test('V12：设置开着时 ⌘[ 回上一层；关着时 ⌘[ 不归设置，再打开还在原来那一层', async ({
  page,
  testHost,
}) => {
  const settings = await openConnectedSettings(page, testHost);
  await openSync(settings);
  await page.keyboard.press(KEYS.back);
  await expect(settings.layer(NOTES)).toBeVisible();
  await settings.openNext(SYNC);
  await page.keyboard.press(KEYS.settings);
  await expect(settings.region).toHaveCount(0);
  await page.keyboard.press(KEYS.back);
  await page.keyboard.press(KEYS.settings);
  await expect(settings.layer(SYNC)).toBeVisible();
});

test('V41：本机 host 连着以后断了，主机组的页画「本机连不上」、不叫醒插件，系统组照常；重连后内容自己回来', async ({
  page,
  testHost,
}) => {
  const imports = recordPageFileImports(page, FIXTURE);
  const socket = await routeHostSocket(page);
  const settings = await openConnectedSettings(page, testHost);
  // 左栏主机那一行的状态点跟着连接变（需求 0300）：连着是绿的，断了不是，机器名断线照写
  const hostDot = settings.group('主机').locator('[data-state]');
  await expect(hostDot).toHaveAttribute('data-state', 'online');
  socket.cut();
  await expect(hostDot).toHaveAttribute('data-state', /^(offline|connecting)$/u);
  await expect(settings.group('主机')).toContainText('本机');
  await settings.openPage(HOST_PAGE);
  await expect(settings.layer(HOST_PAGE).getByRole('status')).toContainText('本机连不上');
  await settings.openPage('界面插件');
  await expect(settings.layer('界面插件').getByRole('status')).toContainText('本机连不上');
  await settings.openPage('快捷键');
  await expect(settings.layer('快捷键').getByRole('region', { name: '外壳' })).toBeVisible();
  expect(imports()).toBe(0);

  // 正看着主机组的页时重连上：不用再点，内容自己挂上
  await settings.openPage(HOST_PAGE);
  socket.restore();
  const hostId = settings.layer(HOST_PAGE).getByLabel('主机编号');
  await expect(hostId).toHaveText(testHost.hostId, RECONNECT_WAIT);
  await expect(hostDot).toHaveAttribute('data-state', 'online');
  expect(imports()).toBe(1);
  // 挂着内容时又断了：占位盖上，重连后还是那份内容
  socket.cut();
  await expect(settings.layer(HOST_PAGE).getByRole('status')).toContainText('本机连不上');
  socket.restore();
  await expect(hostId).toHaveText(testHost.hostId, RECONNECT_WAIT);
});

test('V42：插件还在起时它那一页的几份内容画「正在启动」的占位，起好了换成内容', async ({
  page,
  testHost,
}) => {
  const started = Promise.withResolvers<void>();
  // 夹具的前端部分先压着不给（加载器先探一下取不取得到的 HEAD 照常放）；加载器 10 秒没起好算起不来，压着的这段要短
  await page.route(FIXTURE_PAGE_FILE, async (route) => {
    if (route.request().method() === 'GET') {
      await started.promise;
    }
    await route.fallback();
  });
  const settings = await openConnectedSettings(page, testHost);
  await settings.openPage(NOTES);
  await expect(settings.layer(NOTES).getByText('正在启动 设置页夹具')).toHaveCount(
    NOTES_CONTENTS.length,
  );
  started.resolve();
  await expect(settings.layer(NOTES).getByRole('region')).toHaveText(NOTES_CONTENTS);
});

test.describe('插件起不来', () => {
  // 在页面上 apply 一跑就抛错，插件的前端部分起不来；打包时在 Node 里记登记（没有 document）照常，才打得出包
  const failing = {
    source: PLUGIN_SOURCES.settingsPage,
    overlay: {
      'src/client/index.ts': (original: string) =>
        original.replace(
          '): void {\n',
          "): void {\n  if ('document' in globalThis) {\n    throw new Error('夹具故意起不来');\n  }\n",
        ),
    },
  };
  test.use({ testHostPlugins: [failing] });

  test('V42：插件起不来，host 把它记成有问题、停掉：它的页撤掉、退回总览页说一句，「界面插件」亮红点；设置别的地方照常', async ({
    page,
    testHost,
  }) => {
    const settings = await openConnectedSettings(page, testHost);
    await settings.openPage(NOTES);
    // 一审 S2：说的是起不来被停，不说「停用或卸载」
    await expect(settings.overview.getByRole('status')).toHaveText(
      `「${NOTES}」的设置已经撤掉：提供它的「设置页夹具」起不来，已经停用。去「主机 › 界面插件」看详情。`,
    );
    await expect(
      settings.navItem('界面插件').getByRole('img', { name: '有问题要看' }),
    ).toBeVisible();
    await settings.openPage('关于');
    await expect(settings.layer('关于').getByText('Apache-2.0')).toBeVisible();
    await settings.workbench.fillWithoutScrolling(settings.searchBox, '快捷键');
    await expect(settings.results.getByRole('button').first()).toBeVisible();
  });
});
