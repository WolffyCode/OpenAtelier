import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { DesktopUnderTest } from './desktop-app.ts';

// 需求 0217：Mac 上 ⌘ + 滚轮跟 ⌃ + 滚轮一样缩放画布。滚轮用 Electron 的 sendInputEvent 发：跟真滚轮一样先经过主进程
// 再到页面，验的是 Electron 没把它拿去整页缩放、画布收得到。系统那一层（辅助功能里「按住修饰键滚动来缩放屏幕」）
// 测不到，记在需求 0217 里
const desktop = new DesktopUnderTest();

test.beforeEach(() => desktop.setUp());
test.afterEach(() => desktop.tearDown());

// Electron 的 mouseWheel：deltaY 是正的往上滚，页面收到的 WheelEvent.deltaY 是负的，放大
const WHEEL_UP = 120;

/** 画布区正中（页面坐标）。 */
async function canvasAreaCenter(window: Page): Promise<{ x: number; y: number }> {
  const box = await window.locator('[data-canvas-area]').boundingBox();
  if (box === null) {
    throw new Error('画布区没画出来');
  }
  return { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) };
}

/** 在页面的 `at` 处滚一下滚轮，按着 `modifier`。 */
async function wheelWith(
  app: ElectronApplication,
  at: { x: number; y: number },
  modifier: 'meta' | 'control',
): Promise<void> {
  await app.evaluate(
    ({ BrowserWindow }, { point, held, deltaY }) => {
      const [mainWindow] = BrowserWindow.getAllWindows();
      if (mainWindow === undefined) {
        throw new Error('应用没有打开的窗口');
      }
      mainWindow.webContents.sendInputEvent({
        type: 'mouseWheel',
        x: point.x,
        y: point.y,
        deltaX: 0,
        deltaY,
        canScroll: true,
        modifiers: [held],
      });
    },
    { point: at, held: modifier, deltaY: WHEEL_UP },
  );
}

function pageZoomFactorOf(app: ElectronApplication): Promise<number> {
  return app.evaluate(({ BrowserWindow }) => {
    const [mainWindow] = BrowserWindow.getAllWindows();
    return mainWindow?.webContents.getZoomFactor() ?? Number.NaN;
  });
}

for (const modifier of ['meta', 'control'] as const) {
  test(`${modifier === 'meta' ? '⌘' : '⌃'} + 滚轮缩放的是画布，不是整个页面`, async () => {
    const { app, window } = await desktop.launch();
    const zoomLevel = window.locator('[data-zoom-level]');
    await expect(zoomLevel).toHaveText('100%');
    await wheelWith(app, await canvasAreaCenter(window), modifier);
    await expect(zoomLevel).not.toHaveText('100%');
    expect(await pageZoomFactorOf(app)).toBe(1);
    await desktop.quit(app);
  });
}
