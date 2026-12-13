// 设置（需求 0048、0219、0270）。插件往设置里挂的页见 settings-registry.spec.ts
import { connectHost, expect, expectPluggedHostOnline, test } from '@openatelier/testkit/e2e';
import type { Page, WebSocketRoute } from '@playwright/test';
import { CARDS, WITHOUT_SCROLLING } from '../canvas-shell/workbench-page.ts';
import { openConfigCard } from './config-card.ts';
import { setUpSettingsHost } from './settings-host.ts';
import { SettingsUnderTest } from './settings-page.ts';

test.use({ locale: 'zh-CN' });
setUpSettingsHost();

// 设置面板离窗口四边至少 56（设置界面重新设计第 3.1 节）
const PANEL_WINDOW_GAP = 56;
const MAC_KEYS = { openSettings: 'Meta+,', search: 'Meta+f', newCard: 'Meta+d', close: 'Meta+w' };
// 设置插件的入口（host 上那一版的 page.js）
const SETTINGS_ENTRY = '**/openatelier.settings/**/page.js';
// 页面到测试 host 的套接字（host 的地址是 ws://127.0.0.1:<端口>/ws）
const HOST_SOCKET = /^ws:\/\/127\.0\.0\.1:\d+\/ws$/;

/**
 * 页面到 host 的连接先压着，回放行的函数：页面这边的套接字照样开着，发出的帧攒着；放行时再接上 host、补发攒着的，之后两边照转。
 * 放行之前页面跟 host 握不上手，跟 Mac 客户端刚打开、host 还在拉起时一样。
 */
async function holdHostSocket(page: Page): Promise<() => void> {
  const gate = Promise.withResolvers<void>();
  await page.routeWebSocket(HOST_SOCKET, (socket) => {
    const held: (string | Buffer)[] = [];
    let server: WebSocketRoute | undefined;
    socket.onMessage((message) => {
      if (server === undefined) {
        held.push(message);
        return;
      }
      server.send(message);
    });
    void gate.promise.then(() => {
      const connected = socket.connectToServer();
      connected.onMessage((message) => socket.send(message));
      held.forEach((message) => connected.send(message));
      server = connected;
    });
  });
  return () => gate.resolve();
}

test.describe('设置（需求 0048）', () => {
  test('点设置打开、按 ⌘, 回来：画布的镜头和没发的字都在，布局没变', async ({ page }) => {
    const settings = new SettingsUnderTest(page);
    const { workbench } = settings;
    await workbench.open();
    const note = await workbench.placeCard(CARDS.note, { x: 160, y: 0, w: 308, h: 308 });
    await workbench.placeFarCard(CARDS.counter, { x: 3600, y: 0, w: 228, h: 228 });
    await workbench.card(note.cardId).getByRole('textbox').click(WITHOUT_SCROLLING);
    await page.keyboard.type('还没写完');
    const camera = { x: 57, y: -20, zoom: 0.9 };
    await workbench.setCamera(camera);
    const cardsBefore = (await workbench.canvas()).cards;

    await settings.gearButton.click(WITHOUT_SCROLLING);
    await expect(settings.region).toBeVisible();
    // 设置浮在画布上（需求 0219）：画布还挂着，但整块 inert，点不到也走不进
    await expect(
      page.locator('[inert]').filter({ has: page.locator('[data-canvas-area]') }),
    ).toHaveCount(1);
    await expect(page.getByRole('dialog', { name: '设置' })).toBeVisible();
    expect(await workbench.isTabActive(note.tabId)).toBe(false);
    await page.keyboard.press(MAC_KEYS.newCard);
    await page.keyboard.press(MAC_KEYS.close);
    await expect(settings.region).toBeVisible();

    await page.keyboard.press(MAC_KEYS.openSettings);
    await expect(workbench.card(note.cardId).getByRole('textbox')).toHaveValue('还没写完');
    await expect.poll(() => workbench.camera()).toEqual(camera);
    expect((await workbench.canvas()).cards).toEqual(cardsBefore);
    expect(await workbench.errors()).toEqual([]);
  });

  test('设置浮在压暗的画布上（需求 0219）：离窗口四边至少 56，点暗处回到画布', async ({ page }) => {
    const settings = new SettingsUnderTest(page);
    await settings.open();
    const panel = page.getByRole('dialog', { name: '设置' });
    await expect.poll(() => panel.evaluate((element) => element.getAnimations().length)).toBe(0);
    const box = await panel.boundingBox();
    const viewport = page.viewportSize();
    expect(box).not.toBeNull();
    expect(viewport).not.toBeNull();
    if (box === null || viewport === null) {
      return;
    }
    expect(box.x).toBeGreaterThanOrEqual(PANEL_WINDOW_GAP);
    expect(box.y).toBeGreaterThanOrEqual(PANEL_WINDOW_GAP);
    expect(viewport.width - box.x - box.width).toBeGreaterThanOrEqual(PANEL_WINDOW_GAP);
    expect(viewport.height - box.y - box.height).toBeGreaterThanOrEqual(PANEL_WINDOW_GAP);
    // 左边正中那一条暗处：浮岛停在右下角，这里只有压暗层
    await settings.workbench.page.mouse.click(PANEL_WINDOW_GAP / 2, viewport.height / 2);
    await expect(settings.region).toHaveCount(0);
    await expect(settings.workbench.canvasArea).toBeVisible();
  });

  test('左栏三组（需求 0270）：第一次打开落在系统组的总览页；系统组是通用、外观、快捷键，主机组是界面插件，组件组空着；快捷键从声明列出来，按键能搜到', async ({
    page,
  }) => {
    const settings = new SettingsUnderTest(page);
    await settings.open();
    await expect(settings.groupButton('系统')).toHaveAttribute('aria-current', 'page');
    await expect(settings.overview).toContainText('软件本身的设置');
    await expect(settings.overview.getByRole('button')).toHaveText(['通用', '外观', '快捷键']);
    await expect(settings.group('系统').getByRole('button')).toHaveText([
      '系统',
      '通用',
      '外观',
      '快捷键',
    ]);
    await expect(settings.group('组件')).toContainText('还没有组件的设置');
    await expect(settings.group('主机')).toContainText('本机');
    await expect(settings.navItem('界面插件')).toBeVisible();
    await settings.openPage('通用');
    await expect(settings.layer('通用').getByText('Apache-2.0')).toBeVisible();

    await settings.openPage('快捷键');
    await expect(settings.layer('快捷键').getByRole('region', { name: '外壳' })).toContainText(
      '在右边插一张卡⌘D',
    );
    await page.keyboard.press(MAC_KEYS.search);
    await expect(settings.searchBox).toBeFocused();
    await page.keyboard.type('⌘W');
    await expect(settings.results.getByRole('row').filter({ hasText: '关页签' })).toContainText(
      '快捷键 › 外壳',
    );
    await page.keyboard.press('Enter');
    await expect(settings.shortcutRow('外壳', '关页签')).toContainText('⌘W');
    await expect(settings.shortcutRow('外壳', '关页签')).toBeInViewport();
    await expect(settings.searchBox).toHaveValue('');
  });

  test('刚开窗口、设置还在起就点齿轮（需求 0269）：齿轮按下等着，不开安全模式页；设置起来开的就是设置', async ({
    page,
  }) => {
    const settings = new SettingsUnderTest(page);
    const safeMode = page.getByRole('dialog', { name: '安全模式' });
    const entryGate = Promise.withResolvers<void>();
    // 设置的入口先压着不给：这段时间里设置还在起。先探一下取不取得到的 HEAD 照常放
    await page.route(SETTINGS_ENTRY, async (route) => {
      if (route.request().method() === 'GET') {
        await entryGate.promise;
      }
      await route.fallback();
    });
    await page.goto('/');
    await expectPluggedHostOnline(page);
    await settings.gearButton.click(WITHOUT_SCROLLING);
    await expect(settings.gearButton).toHaveAttribute('aria-busy', 'true');
    await expect(safeMode).toHaveCount(0);
    entryGate.resolve();
    await expect(settings.region).toBeVisible();
    await expect(settings.gearButton).toHaveAttribute('aria-busy', 'false');
    await expect(safeMode).toHaveCount(0);
  });

  test('还没跟本机 host 握手就按 ⌘,（0269 一审 M1、S4：Mac 客户端刚打开时）：齿轮按下等着，不开安全模式页；握上手、设置起来开的就是设置', async ({
    page,
  }) => {
    const settings = new SettingsUnderTest(page);
    const safeMode = page.getByRole('dialog', { name: '安全模式' });
    const releaseHost = await holdHostSocket(page);
    await page.goto('/');
    await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
    await page.keyboard.press(MAC_KEYS.openSettings);
    await expect(settings.gearButton).toHaveAttribute('aria-busy', 'true');
    await expect(safeMode).toHaveCount(0);
    releaseHost();
    await expect(settings.region).toBeVisible();
    await expect(settings.gearButton).toHaveAttribute('aria-busy', 'false');
    await expect(safeMode).toHaveCount(0);
  });

  test('一张画布都没有时也能打开设置', async ({ page }) => {
    const settings = new SettingsUnderTest(page);
    const { workbench } = settings;
    await workbench.open();
    const { activeCanvasId } = await workbench.canvasList();
    await workbench.dispatchCanvasList('deleteCanvas', { canvasId: activeCanvasId });
    await expect(page.getByText('还没有画布')).toBeVisible();
    await page.keyboard.press(MAC_KEYS.openSettings);
    await expect(settings.searchBox).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByText('还没有画布')).toBeVisible();
  });
});

// 设置夹具的开关要写进 host 的配置：host 没了就写不进去，失败写在卡内、不冒成没人接的错误（需求 0109）
test('插件配置写入失败显示在卡内，不产生未处理错误', async ({ page, testHost }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await connectHost(page, testHost);
  const card = await openConfigCard(page);
  await testHost.stop();
  await expect
    .poll(() => page.evaluate(() => globalThis.openatelierTest?.hosts.list()[0]?.state))
    .toBe('offline');
  const toggle = card.getByRole('switch', { name: '配置开关' });
  await toggle.click(WITHOUT_SCROLLING);
  await expect(card.getByRole('alert')).toContainText('设置没有保存');
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  expect(errors).toEqual([]);
});
