import { expect, test, type Page } from '@playwright/test';
import { WITHOUT_SCROLLING } from '../e2e/canvas-shell/workbench-page.ts';
import { DesktopUnderTest } from './desktop-app.ts';

// 需求 0197：不要系统标题栏、也没有页面的顶栏，画布铺满整个窗口；红绿灯垫在左上角那块 76 × 32 的浮块里居中，
// 拖窗口只认那块和顶边 8 像素的细条。这几个值是主进程定的（apps/desktop/src/main.ts）和页面定的
// （packages/workbench/src/window-chrome/traffic-chip.ts）
const OVERLAY_HEIGHT = 44;
const TRAFFIC_LIGHTS = { x: 20, y: 21 };
const CHIP = { x: 12, y: 12, width: 76, height: 32 };
const STRIP_HEIGHT = 8;
// 红绿灯那一条：新开的卡从它下面开始
const TRAFFIC_BAND = 56;
const NOTE_CARD = 'alice.test-cards/note';
// 写入一直失败：存储提示条一直浮在窗口顶上正中
const ALWAYS = 1000;
// 一个点一个点去试拖动区域的步长，比任何一个能点的东西的边都短
const SAMPLE_STEP = 2;
// 拖动区以外，每隔这么远试一个点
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

/** 红绿灯那块和顶边细条以外的一片点：都不该能拖窗口。 */
function contentPoints(size: { width: number; height: number }): Point[] {
  const xs = Array.from(
    { length: Math.floor(size.width / CONTENT_SAMPLE_STEP) },
    (_, i) => i * CONTENT_SAMPLE_STEP + SAMPLE_STEP,
  );
  const ys = Array.from(
    { length: Math.floor(size.height / CONTENT_SAMPLE_STEP) },
    (_, i) => i * CONTENT_SAMPLE_STEP + STRIP_HEIGHT + SAMPLE_STEP,
  );
  const isInChip = (point: Point): boolean =>
    point.x >= CHIP.x &&
    point.x < CHIP.x + CHIP.width &&
    point.y >= CHIP.y &&
    point.y < CHIP.y + CHIP.height;
  return xs.flatMap((x) => ys.map((y) => ({ x, y }))).filter((point) => !isInChip(point));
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

test('没有系统标题栏和顶栏：页面铺满整个窗口，红绿灯在左上角那块里居中；画布区从窗口左上角开始，新开的卡从红绿灯那条下面开始', async () => {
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
  const overlayHeight = await window.evaluate(
    () => navigator.windowControlsOverlay?.getTitlebarAreaRect().height,
  );
  expect(overlayHeight).toBe(OVERLAY_HEIGHT);

  expect(await window.locator('[data-window-chip]').boundingBox()).toEqual(CHIP);
  const viewport = await viewportOf(window);
  expect(await window.locator('[data-window-drag-strip]').boundingBox()).toEqual({
    x: 0,
    y: 0,
    width: viewport.width,
    height: STRIP_HEIGHT,
  });
  expect(await window.getByRole('banner').count()).toBe(0);
  expect(await window.getByRole('region', { name: '画布' }).boundingBox()).toEqual({
    x: 0,
    y: 0,
    width: viewport.width,
    height: viewport.height,
  });
  await window.evaluate(([cardType]) => globalThis.openatelierTest?.createCard(cardType), [
    NOTE_CARD,
  ] as const);
  await expect.poll(() => cardTop(window)).toBeGreaterThanOrEqual(TRAFFIC_BAND);
});

test('拖窗口只认红绿灯那块和顶边细条，别处都不是；伸进来的提示条、菜单都从里面挖了出来', async () => {
  const { window } = await desktop.launchWithTestHook();
  const viewport = await viewportOf(window);
  // 写一直失败：顶上正中浮出「存储空间不够」，带「刷新」按钮
  await window.evaluate(
    ([times]) => globalThis.openatelierTest?.storage.failWrites('quota', times),
    [ALWAYS] as const,
  );
  await window.evaluate(([cardType]) => globalThis.openatelierTest?.createCard(cardType), [
    NOTE_CARD,
  ] as const);
  const banner = window.getByRole('alert');
  await expect(banner.getByRole('button')).toBeVisible();

  // 红绿灯那块正中、它的四个角里面一点；顶边细条最左、正中、最右
  const zones: Point[] = [
    { x: CHIP.x + CHIP.width / 2, y: CHIP.y + CHIP.height / 2 },
    { x: CHIP.x + SAMPLE_STEP, y: CHIP.y + SAMPLE_STEP },
    { x: CHIP.x + CHIP.width - SAMPLE_STEP, y: CHIP.y + CHIP.height - SAMPLE_STEP },
    { x: SAMPLE_STEP, y: SAMPLE_STEP },
    { x: viewport.width / 2, y: SAMPLE_STEP },
    { x: viewport.width - SAMPLE_STEP, y: STRIP_HEIGHT - SAMPLE_STEP },
  ];
  const withBanner = await probeDragRegions(window, [...zones, ...contentPoints(viewport)]);
  expect(withBanner.covered).toEqual([]);
  expect(withBanner.draggable.slice(0, zones.length)).toEqual(zones.map(() => true));
  expect(withBanner.draggable.slice(zones.length)).not.toContain(true);

  // 在红绿灯那块旁边的画布上开右键菜单：菜单伸进那块和顶边细条也能点
  await window
    .getByRole('region', { name: '画布' })
    .dispatchEvent('contextmenu', { button: 2, clientX: CHIP.x + CHIP.width + 4, clientY: CHIP.y });
  const menu = window.getByRole('menu');
  await expect(menu).toBeVisible();
  const withMenu = await probeDragRegions(window, []);
  expect(withMenu.covered).toEqual([]);
});

test('开着设置也能拖窗口（需求 0219）：压暗层不挖掉红绿灯那块和顶边细条，设置面板里能点的都不在拖动区里', async () => {
  const { window } = await desktop.launchWithTestHook();
  const viewport = await viewportOf(window);
  await window
    .getByRole('toolbar', { name: '浮岛' })
    .getByRole('button', { name: '设置', exact: true })
    .click(WITHOUT_SCROLLING);
  await expect(window.getByRole('dialog', { name: '设置' })).toBeVisible();
  const zones: Point[] = [
    { x: CHIP.x + CHIP.width / 2, y: CHIP.y + CHIP.height / 2 },
    { x: SAMPLE_STEP, y: SAMPLE_STEP },
    { x: viewport.width / 2, y: SAMPLE_STEP },
    { x: viewport.width - SAMPLE_STEP, y: STRIP_HEIGHT - SAMPLE_STEP },
  ];
  const withSettings = await probeDragRegions(window, [...zones, ...contentPoints(viewport)]);
  expect(withSettings.covered).toEqual([]);
  expect(withSettings.draggable.slice(0, zones.length)).toEqual(zones.map(() => true));
  expect(withSettings.draggable.slice(zones.length)).not.toContain(true);
});
