import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { DesktopUnderTest } from './desktop-app.ts';

// 需求 0025：全屏键在页面之前由主进程截下，切的是原生全屏（跟点绿灯同一个状态）；⌘W 由页面截下，不再关窗口。
// 按键用 Electron 的 sendInputEvent 发：它跟真按键一样先经过主进程的 before-input-event；
// Playwright 的 keyboard 走调试协议，直接送进页面，主进程看不到
const desktop = new DesktopUnderTest();
// macOS 进出全屏有一段动画
const FULL_SCREEN_TIMEOUT_MS = 5000;

test.beforeEach(() => desktop.setUp());
test.afterEach(() => desktop.tearDown());

async function press(
  app: ElectronApplication,
  key: { readonly keyCode: string; readonly modifiers: readonly ('meta' | 'control')[] },
): Promise<void> {
  await app.evaluate(({ BrowserWindow }, { keyCode, modifiers }) => {
    const [mainWindow] = BrowserWindow.getAllWindows();
    if (mainWindow === undefined) {
      throw new Error('应用没有打开的窗口');
    }
    // sendInputEvent 只在窗口有焦点时送得进去；show() 会把焦点给它
    mainWindow.show();
    for (const type of ['keyDown', 'keyUp'] as const) {
      mainWindow.webContents.sendInputEvent({ type, keyCode, modifiers: [...modifiers] });
    }
  }, key);
}

function windowState(app: ElectronApplication): Promise<{ count: number; isFullScreen: boolean }> {
  return app.evaluate(({ BrowserWindow }) => {
    const windows = BrowserWindow.getAllWindows();
    return { count: windows.length, isFullScreen: windows[0]?.isFullScreen() ?? false };
  });
}

async function expectFullScreen(app: ElectronApplication, isFullScreen: boolean): Promise<void> {
  await expect
    .poll(async () => (await windowState(app)).isFullScreen, { timeout: FULL_SCREEN_TIMEOUT_MS })
    .toBe(isFullScreen);
}

/** 页面收到的 keydown：键名和有没有被截下。 */
async function recordKeys(page: Page): Promise<() => Promise<string[]>> {
  await page.evaluate(() => {
    globalThis.receivedKeys = [];
    // 捕获阶段、比外壳晚登记：外壳截下的键也看得到，只是已经被它 preventDefault 了
    window.addEventListener(
      'keydown',
      (event) => {
        globalThis.receivedKeys?.push(`${event.key}:${String(event.defaultPrevented)}`);
      },
      true,
    );
  });
  return () => page.evaluate(() => globalThis.receivedKeys ?? []);
}

declare global {
  // 用例往页面里记它收到的按键
  var receivedKeys: string[] | undefined;
}

const META_ENTER = { keyCode: 'Enter', modifiers: ['meta'] } as const;

test('⌘↩ 进原生全屏，页面收不到这个键；全屏时 Esc 交给页面，不退出；再按 ⌘↩ 退出', async () => {
  const { app, window } = await desktop.launch();
  const receivedKeys = await recordKeys(window);
  await press(app, META_ENTER);
  await expectFullScreen(app, true);
  // 页面里没有全屏元素：不是网页全屏
  expect(await window.evaluate(() => document.fullscreenElement)).toBeNull();
  await press(app, { keyCode: 'Escape', modifiers: [] });
  await expect.poll(receivedKeys).toEqual(['Escape:false']);
  expect((await windowState(app)).isFullScreen).toBe(true);
  await press(app, META_ENTER);
  await expectFullScreen(app, false);
  await desktop.quit(app);
});

test('⌘W 由页面截下，窗口还在', async () => {
  const { app, window } = await desktop.launch();
  const receivedKeys = await recordKeys(window);
  await press(app, { keyCode: 'W', modifiers: ['meta'] });
  await expect.poll(receivedKeys).toEqual(['w:true']);
  expect((await windowState(app)).count).toBe(1);
  await desktop.quit(app);
});
