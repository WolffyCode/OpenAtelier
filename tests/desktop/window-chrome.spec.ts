import { expect, test, type Page } from '@playwright/test';
import { DesktopUnderTest } from './desktop-app.ts';

// 需求 0011：不要系统标题栏，红绿灯浮在页面上，顶上 40 像素那条拖动窗口。这几个值是主进程定的（apps/desktop/src/main.ts）；
// 需求 0012 把红绿灯挪到 17，红灯的圆心落在 x=24，跟窄条图标一条竖线
const TITLEBAR_HEIGHT = 40;
const TRAFFIC_LIGHTS = { x: 17, y: 13 };
// 三个灯各 14、间隔 9；画布名离最右边那个灯 12
const TRAFFIC_LIGHTS_WIDTH = 60;
const TITLE_GAP = 12;
const CARD_GAP = 12;
const NOTE_CARD = 'alice.test-cards/note';
// 写入一直失败：存储提示条一直浮在窗口顶上正中
const ALWAYS = 1000;
// 一个点一个点去试拖动区域的步长，比任何一个能点的东西的边都短
const SAMPLE_STEP = 2;
// 顶上那条里试的几个高度：贴着顶边、红绿灯中线、红绿灯下面（离第一行卡片的缩放把手还有几个像素）
const BAND_SAMPLE_Y = [4, 20, 30];
// 顶上那条下面，每隔这么远试一个点
const CONTENT_SAMPLE_STEP = 40;
// 能点的东西：按钮、菜单项、输入框，以及卡片的缩放把手
const INTERACTIVE = [
  'button',
  'a[href]',
  'input',
  'textarea',
  'select',
  '[role="menuitem"]',
  '[role="tab"]',
  '[tabindex]:not([tabindex="-1"])',
  '[data-edge]',
].join(', ');

declare global {
  // Chromium 的 Window Controls Overlay，TypeScript 的 DOM 类型里还没有
  interface Navigator {
    readonly windowControlsOverlay?: {
      getTitlebarAreaRect(): DOMRect;
    };
  }
}

interface Point {
  readonly x: number;
  readonly y: number;
}

interface DragProbe {
  /** 给的那些点，各自落没落在拖动区域里。 */
  readonly draggable: boolean[];
  /** 能点、却有一部分落在拖动区域里的元素。 */
  readonly covered: string[];
}

const desktop = new DesktopUnderTest();

test.beforeEach(() => desktop.setUp());
test.afterEach(() => desktop.tearDown());

/**
 * 照 Chromium 算拖动区域的办法在页面里算一遍：只看标了 app-region 的元素，按文档顺序把 drag 的框并进来、
 * 把 no-drag 的框挖掉，不管谁盖在谁上面。真的拖窗口走系统的鼠标事件，Playwright 发的事件进不到那一层。
 */
function probeDragRegions(window: Page, points: readonly Point[]): Promise<DragProbe> {
  return window.evaluate(
    ([samplePoints, interactive, step]) => {
      const regions = [...document.querySelectorAll('*')].flatMap((element) => {
        const style = getComputedStyle(element);
        const region =
          style.getPropertyValue('app-region') || style.getPropertyValue('-webkit-app-region');
        if (region !== 'drag' && region !== 'no-drag') {
          return [];
        }
        return [{ isDrag: region === 'drag', box: element.getBoundingClientRect() }];
      });
      const isDraggable = (x: number, y: number): boolean =>
        regions.reduce((state, { isDrag, box }) => {
          const isInside = x >= box.left && x < box.right && y >= box.top && y < box.bottom;
          return isInside ? isDrag : state;
        }, false);
      const hasDraggablePoint = (box: DOMRect): boolean => {
        const xs = Array.from(
          { length: Math.ceil(box.width / step) },
          (_, i) => box.left + i * step,
        );
        const ys = Array.from(
          { length: Math.ceil(box.height / step) },
          (_, i) => box.top + i * step,
        );
        return xs.some((x) => ys.some((y) => isDraggable(x, y)));
      };
      const covered = [...document.querySelectorAll(interactive)]
        .filter((element) => hasDraggablePoint(element.getBoundingClientRect()))
        .map((element) => element.getAttribute('aria-label') ?? element.outerHTML.slice(0, 120));
      return { draggable: samplePoints.map((point) => isDraggable(point.x, point.y)), covered };
    },
    [points, INTERACTIVE, SAMPLE_STEP] as const,
  );
}

/** 顶上那条下面的一片点：都不该能拖窗口。 */
function contentPoints(size: { width: number; height: number }): Point[] {
  const xs = Array.from(
    { length: Math.floor(size.width / CONTENT_SAMPLE_STEP) },
    (_, i) => i * CONTENT_SAMPLE_STEP,
  );
  const ys = Array.from(
    { length: Math.floor((size.height - TITLEBAR_HEIGHT) / CONTENT_SAMPLE_STEP) },
    (_, i) => TITLEBAR_HEIGHT + i * CONTENT_SAMPLE_STEP,
  );
  return xs.flatMap((x) => ys.map((y) => ({ x, y })));
}

function viewportOf(window: Page): Promise<{ width: number; height: number }> {
  return window.evaluate(() => ({ width: innerWidth, height: innerHeight }));
}

function cardTop(window: Page): Promise<number> {
  return window.evaluate(() => {
    const card = document.querySelector('[data-card-id]');
    if (card === null) {
      throw new Error('画布上没有卡片');
    }
    return card.getBoundingClientRect().top;
  });
}

test('没有系统标题栏：页面铺满整个窗口，红绿灯浮在顶栏里；画布名从红绿灯右边开始，窄条和画布区从顶栏下面开始', async () => {
  const { app, window } = await desktop.launchWithTestHook();
  const frame = await app.evaluate(({ BrowserWindow }) => {
    const [mainWindow] = BrowserWindow.getAllWindows();
    if (mainWindow === undefined) {
      throw new Error('应用没有打开的窗口');
    }
    return {
      bounds: mainWindow.getBounds(),
      content: mainWindow.getContentBounds(),
      trafficLights: mainWindow.getWindowButtonPosition(),
    };
  });
  // 有系统标题栏时，内容区比窗口矮一截、往下错开一截
  expect(frame.content).toEqual(frame.bounds);
  expect(frame.trafficLights).toEqual(TRAFFIC_LIGHTS);

  await window.evaluate(
    ([cardType]) => globalThis.openatelierTest?.createCard(cardType, { col: 0, row: 0 }),
    [NOTE_CARD] as const,
  );
  // 平台给的标题栏区域：红绿灯右边那一截，高 40（浮层不显示时是空的）；红绿灯占着它左边那块
  const titlebarArea = await window.evaluate(() => {
    const overlay = navigator.windowControlsOverlay;
    if (overlay === undefined) {
      throw new Error('页面上没有 Window Controls Overlay');
    }
    const rect = overlay.getTitlebarAreaRect();
    return { x: rect.x, height: rect.height };
  });
  expect(titlebarArea.height).toBe(TITLEBAR_HEIGHT);
  expect(titlebarArea.x).toBeGreaterThan(TRAFFIC_LIGHTS.x);
  // 画布名固定从红绿灯右边 12 像素开始；titlebar-area-x 进出全屏后会变，不拿它定位置（需求 0012）
  const canvasTitle = await window.locator('header [data-canvas-title]').boundingBox();
  expect(canvasTitle?.x).toBe(TRAFFIC_LIGHTS.x + TRAFFIC_LIGHTS_WIDTH + TITLE_GAP);
  const rail = await window.getByRole('navigation').boundingBox();
  expect(rail?.y).toBe(TITLEBAR_HEIGHT);
  expect(rail?.x).toBe(0);
  await expect.poll(() => cardTop(window)).toBe(TITLEBAR_HEIGHT + CARD_GAP);
});

test('顶上那一整条能拖动窗口，伸进去的提示条、菜单和缩放把手都从里面挖了出来', async () => {
  const { window } = await desktop.launchWithTestHook();
  const viewport = await viewportOf(window);
  // 写一直失败：顶上正中浮出「存储空间不够」，带「刷新」按钮。贴着第一行的卡，北边的缩放把手伸进顶上那条
  await window.evaluate(
    ([cardType, times]) => {
      globalThis.openatelierTest?.storage.failWrites('quota', times);
      return globalThis.openatelierTest?.createCard(cardType, { col: 0, row: 0 });
    },
    [NOTE_CARD, ALWAYS] as const,
  );
  const banner = window.getByRole('alert');
  await expect(banner.getByRole('button')).toBeVisible();
  const bannerBox = await banner.boundingBox();
  expect(bannerBox?.y).toBeLessThan(TITLEBAR_HEIGHT);

  // 空白处：红绿灯右边、红绿灯下面、画布名右边、最右边
  const blank: Point[] = [
    { x: 100, y: 20 },
    { x: 40, y: 32 },
    { x: 100, y: 30 },
    ...BAND_SAMPLE_Y.map((y) => ({ x: viewport.width - CARD_GAP, y })),
  ];
  const withBanner = await probeDragRegions(window, [...blank, ...contentPoints(viewport)]);
  expect(withBanner.covered).toEqual([]);
  expect(withBanner.draggable.slice(0, blank.length)).toEqual(blank.map(() => true));
  expect(withBanner.draggable.slice(blank.length)).not.toContain(true);

  // 菜单被挤到窗口顶边（弹层离窗口边至少 8 像素）：从当前画布的图标上、在顶上那条的高度打开右键菜单
  await window
    .getByRole('navigation')
    .locator('[aria-current="true"]')
    .dispatchEvent('contextmenu', { button: 2, clientX: CARD_GAP, clientY: BAND_SAMPLE_Y[0] });
  const menu = window.getByRole('menu');
  await expect(menu).toBeVisible();
  expect((await menu.boundingBox())?.y).toBeLessThan(TITLEBAR_HEIGHT);
  const withMenu = await probeDragRegions(window, []);
  expect(withMenu.covered).toEqual([]);
});
