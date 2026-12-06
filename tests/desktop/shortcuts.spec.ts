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
  await app.evaluate(({ BrowserWindow, app: electronApp }, { keyCode, modifiers }) => {
    const [mainWindow] = BrowserWindow.getAllWindows();
    if (mainWindow === undefined) {
      throw new Error('应用没有打开的窗口');
    }
    // 先把应用激活到最前面：别的应用在前面时，macOS 不让后台应用的窗口进全屏，setFullScreen 不生效；
    // sendInputEvent 也要窗口有焦点
    electronApp.focus({ steal: true });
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

/**
 * 记下窗口进出全屏的动画什么时候走完。isFullScreen() 在动画一开始就变了，动画没走完时按的键会打断它，
 * 所以每一步都等动画走完（enter-full-screen、leave-full-screen）再往下按。
 */
async function recordFullScreenTransitions(
  app: ElectronApplication,
): Promise<() => Promise<string[]>> {
  await app.evaluate(({ BrowserWindow }) => {
    const [mainWindow] = BrowserWindow.getAllWindows();
    globalThis.fullScreenTransitions = [];
    mainWindow?.on('enter-full-screen', () => globalThis.fullScreenTransitions?.push('enter'));
    mainWindow?.on('leave-full-screen', () => globalThis.fullScreenTransitions?.push('leave'));
  });
  return () => app.evaluate(() => globalThis.fullScreenTransitions ?? []);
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
  // 用例往主进程里记窗口进出全屏的动画走完了几次
  var fullScreenTransitions: string[] | undefined;
}

const META_ENTER = { keyCode: 'Enter', modifiers: ['meta'] } as const;

test('⌘↩ 进原生全屏，页面收不到这个键；全屏时 Esc 交给页面，不退出；再按 ⌘↩ 退出', async () => {
  const { app, window } = await desktop.launch();
  const receivedKeys = await recordKeys(window);
  const transitions = await recordFullScreenTransitions(app);
  await press(app, META_ENTER);
  await expect.poll(transitions, { timeout: FULL_SCREEN_TIMEOUT_MS }).toEqual(['enter']);
  expect((await windowState(app)).isFullScreen).toBe(true);
  // 页面里没有全屏元素：不是网页全屏
  expect(await window.evaluate(() => document.fullscreenElement)).toBeNull();
  await press(app, { keyCode: 'Escape', modifiers: [] });
  await expect.poll(receivedKeys).toEqual(['Escape:false']);
  // 要是 Esc 让窗口退出全屏，isFullScreen() 在退出动画一开始就变成 false
  expect((await windowState(app)).isFullScreen).toBe(true);
  await press(app, META_ENTER);
  await expect.poll(transitions, { timeout: FULL_SCREEN_TIMEOUT_MS }).toEqual(['enter', 'leave']);
  expect((await windowState(app)).isFullScreen).toBe(false);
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
