import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { DesktopUnderTest } from './desktop-app.ts';

// 需求 0217：Mac 上 ⌘ + 滚轮缩放画布、⌘ + 拖平移画布。滚轮、指针都用 Electron 的 sendInputEvent 发：跟真鼠标一样先经过
// 主进程再到页面，验的是 Electron 没把它们拿去整页缩放、画布收得到。系统那一层（辅助功能里「按住修饰键滚动来缩放屏幕」）
// 测不到，记在需求 0217 里
const desktop = new DesktopUnderTest();

test.beforeEach(() => desktop.setUp());
test.afterEach(() => desktop.tearDown());

// Electron 的 mouseWheel：deltaY 是正的往上滚，页面收到的 WheelEvent.deltaY 是负的，放大
const WHEEL_UP = 120;
const DRAG_STEPS = 8;
const DRAG_BY = 160;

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

/** 按着 ⌘ 从 `from` 拖到 `to`（页面坐标），中间走几步、过了拖动的门槛。 */
async function dragWithMeta(
  app: ElectronApplication,
  from: { x: number; y: number },
  to: { x: number; y: number },
): Promise<void> {
  await app.evaluate(
    ({ BrowserWindow }, { start, end, steps }) => {
      const [mainWindow] = BrowserWindow.getAllWindows();
      if (mainWindow === undefined) {
        throw new Error('应用没有打开的窗口');
      }
      const send = (type: 'mouseDown' | 'mouseMove' | 'mouseUp', x: number, y: number): void => {
        mainWindow.webContents.sendInputEvent({
          type,
          x: Math.round(x),
          y: Math.round(y),
          button: 'left',
          clickCount: 1,
          modifiers: ['meta', 'leftbuttondown'],
        });
      };
      send('mouseDown', start.x, start.y);
      for (let step = 1; step <= steps; step += 1) {
        const ratio = step / steps;
        send('mouseMove', start.x + (end.x - start.x) * ratio, start.y + (end.y - start.y) * ratio);
      }
      send('mouseUp', end.x, end.y);
    },
    { start: from, end: to, steps: DRAG_STEPS },
  );
}

/** 世界层此刻的 transform：平移了它就变。 */
function worldTransformOf(window: Page): Promise<string> {
  return window
    .locator('[data-canvas-world]')
    .evaluate((element) => getComputedStyle(element).transform);
}

function pageZoomFactorOf(app: ElectronApplication): Promise<number> {
  return app.evaluate(({ BrowserWindow }) => {
    const [mainWindow] = BrowserWindow.getAllWindows();
    return mainWindow?.webContents.getZoomFactor() ?? Number.NaN;
  });
}

for (const modifier of ['meta', 'control'] as const) {
  test(`${modifier === 'meta' ? '⌘ + 滚轮' : '捏合（浏览器报成 ⌃ + 滚轮）'}缩放的是画布，不是整个页面`, async () => {
    const { app, window } = await desktop.launch();
    const zoomLevel = window.locator('[data-zoom-level]');
    await expect(zoomLevel).toHaveText('100%');
    await wheelWith(app, await canvasAreaCenter(window), modifier);
    await expect(zoomLevel).not.toHaveText('100%');
    expect(await pageZoomFactorOf(app)).toBe(1);
    await desktop.quit(app);
  });
}

test('⌘ + 拖空白处平移画布，比例不变', async () => {
  const { app, window } = await desktop.launch();
  const before = await worldTransformOf(window);
  const center = await canvasAreaCenter(window);
  await dragWithMeta(app, center, { x: center.x - DRAG_BY, y: center.y - DRAG_BY / 2 });
  await expect.poll(() => worldTransformOf(window)).not.toBe(before);
  await expect(window.locator('[data-zoom-level]')).toHaveText('100%');
  await desktop.quit(app);
});
