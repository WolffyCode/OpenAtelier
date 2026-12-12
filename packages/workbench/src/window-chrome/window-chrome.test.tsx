import '@openatelier/ui/theme.css';
import {
  CARD_GAP,
  minimapProjectionOf,
  minimapRectOf,
  screenPointOf,
  screenViewOf,
  worldAtMinimap,
  type WorldRect,
} from '@openatelier/client-core';
import { GRID_ROWS } from '@openatelier/sdk';
import { afterEach, describe, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import {
  activeCanvasOf,
  cameraOnScreen,
  canvasArea,
  cardElement,
  coveredCornersOf,
  placeCard,
  renderWorkbench,
  shellPrefKey,
} from '../testing.tsx';
import { TRAFFIC_BAND, TRAFFIC_CHIP, TRAFFIC_CHIP_CORNER } from './traffic-chip.ts';
import { appRegionOf, stubDesktopWindow } from './window-chrome-testing.ts';

const PLACEMENT_KEY = shellPrefKey('island-placement');
const CHIP_SELECTOR = '[data-window-chip]';
const STRIP_SELECTOR = '[data-window-drag-strip]';
const STRIP_HEIGHT = 8;
// 看全部时四边留的边（client-core camera.ts 的 FIT_MARGIN_PX）
const FIT_MARGIN = 48;
// 小地图 212 × 132（minimap.tsx）
const MINIMAP_SIZE = { width: 212, height: 132 };
const NEAR_CARD = { x: 12, y: 12, w: 228, h: 308 };
const FAR_CARD = { x: 4000, y: 2000, w: 400, h: 300 };
const BELOW_CARD = { x: 12, y: 3000, w: 228, h: 308 };
// 两张卡中间的空处
const BLANK_POINT = { x: 2000, y: 1000 };

afterEach(() => {
  localStorage.removeItem(PLACEMENT_KEY);
});

function element(selector: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(selector);
}

function islandBox(): DOMRect {
  const island = element('[data-island-edge]');
  if (island === null) {
    throw new Error('找不到浮岛');
  }
  return island.getBoundingClientRect();
}

describe('窗口外层（需求 0197）', () => {
  test('浏览器页面里没有红绿灯：不画左上角那块，也没有顶边拖窗口的细条', async () => {
    await renderWorkbench();
    await expect.poll(() => element('[data-island-edge]')).not.toBeNull();
    expect(element(CHIP_SELECTOR)).toBeNull();
    expect(element(STRIP_SELECTOR)).toBeNull();
  });

  test('Mac 客户端：左上角 76 × 32 那块离左、上各 12，顶边一条 8 像素高、整个窗口宽的细条，两处都拖窗口；进全屏两处都没了', async () => {
    const controls = stubDesktopWindow();
    await renderWorkbench();
    await expect.poll(() => element(CHIP_SELECTOR)).not.toBeNull();
    expect(element(CHIP_SELECTOR)?.getBoundingClientRect()).toMatchObject({
      left: TRAFFIC_CHIP.left,
      top: TRAFFIC_CHIP.top,
      width: TRAFFIC_CHIP.width,
      height: TRAFFIC_CHIP.height,
    });
    expect(element(STRIP_SELECTOR)?.getBoundingClientRect()).toMatchObject({
      left: 0,
      top: 0,
      width: window.innerWidth,
      height: STRIP_HEIGHT,
    });
    expect(appRegionOf(CHIP_SELECTOR)).toBe('drag');
    expect(appRegionOf(STRIP_SELECTOR)).toBe('drag');
    controls.toggleFullScreen();
    await expect.poll(() => element(CHIP_SELECTOR)).toBeNull();
    expect(element(STRIP_SELECTOR)).toBeNull();
  });

  test('页面里正拖着东西时两处都不当拖动区，松手后恢复：指针进了这两处拖动也不会被系统抢走', async () => {
    stubDesktopWindow();
    await renderWorkbench();
    await expect.poll(() => element(CHIP_SELECTOR)).not.toBeNull();
    document.body.dataset.pointerDragging = 'true';
    expect(appRegionOf(CHIP_SELECTOR)).toBe('no-drag');
    expect(appRegionOf(STRIP_SELECTOR)).toBe('no-drag');
    Reflect.deleteProperty(document.body.dataset, 'pointerDragging');
    expect(appRegionOf(CHIP_SELECTOR)).toBe('drag');
  });
});

describe('有红绿灯那块时让开它（需求 0197）', () => {
  test('浮岛贴在上边最左时，停在那块右边', async () => {
    stubDesktopWindow();
    localStorage.setItem(PLACEMENT_KEY, JSON.stringify({ edge: 'top', ratio: 0 }));
    await renderWorkbench();
    await expect.poll(() => islandBox().left).toBeCloseTo(TRAFFIC_CHIP_CORNER.width, 0);
  });

  test('浮岛贴在左边最上时，停在那块下面', async () => {
    stubDesktopWindow();
    localStorage.setItem(PLACEMENT_KEY, JSON.stringify({ edge: 'left', ratio: 0 }));
    await renderWorkbench();
    await expect.poll(() => islandBox().top).toBeCloseTo(TRAFFIC_CHIP_CORNER.height, 0);
  });

  test('放大一张卡：顶上让开红绿灯那一条 56，底下让开浮岛那一条', async () => {
    stubDesktopWindow();
    const { runtime } = await renderWorkbench();
    const cardId = await placeCard(runtime, { x: 12, y: 80, w: 200, h: 200 });
    await activeCanvasOf(runtime).dispatch('maximizeCard', { cardId });
    await expect
      .poll(() => cardElement(cardId).getBoundingClientRect().top)
      .toBeCloseTo(TRAFFIC_BAND, 0);
  });

  test('画布的「一屏」从那块下面算：一行的高是红绿灯那一条下面的高分成 16 份', async () => {
    stubDesktopWindow();
    const { runtime } = await renderWorkbench();
    const expected = (window.innerHeight - TRAFFIC_BAND - CARD_GAP) / GRID_ROWS;
    await expect.poll(() => runtime.cellSize().h).toBeCloseTo(expected, 3);
    // 新开的卡在眼前找空位：从那块下面开始摆，不会压在红绿灯底下
    const canvasId = runtime.canvasList.getState().activeCanvasId;
    if (canvasId === null) {
      throw new Error('应该有一张画布');
    }
    const { cardId } = await runtime.createBlankCard({ canvasId });
    await expect
      .poll(() => cardElement(cardId).getBoundingClientRect().top)
      .toBeGreaterThanOrEqual(TRAFFIC_BAND);
  });

  // 小窗口里面板离边只留 12，顶上要另外让开红绿灯那一条（需求 0219）
  for (const windowSize of [null, { width: 720, height: 540 }] as const) {
    const windowName = windowSize === null ? '默认窗口' : '小窗口 720 × 540';
    test(`开着设置时设置面板顶上让开红绿灯那一条（${windowName}）：从 56 开始，四个角都点得到，不被红绿灯那块和浮岛盖住`, async () => {
      // 浮岛在默认的右下角：顶上只有红绿灯那一条要让
      stubDesktopWindow();
      const { runtime } = await renderWorkbench();
      if (windowSize !== null) {
        await page.viewport(windowSize.width, windowSize.height);
      }
      runtime.settings.toggle();
      const settingsPanel = page.getByRole('dialog', { name: '设置' });
      await expect.element(settingsPanel).toBeVisible();
      // 面板长的时候在缩放，量出来的四个角是半路上的
      await Promise.all(
        settingsPanel
          .element()
          .getAnimations()
          .map((each) => each.finished),
      );
      expect(settingsPanel.element().getBoundingClientRect().top).toBeGreaterThanOrEqual(
        TRAFFIC_BAND,
      );
      expect(coveredCornersOf(settingsPanel.element())).toEqual([]);
    });
  }

  test('⇧⌘1 看全部：有红绿灯时只框进它下面那一屏，最上面那张卡的上沿在 56 再往下留的边（48）下面（需求 0191 接 0197）', async () => {
    stubDesktopWindow();
    const { runtime } = await renderWorkbench();
    // 上下摆得远：框的时候是高度不够，最上面那张正好贴着留的边
    const near = await placeCard(runtime, NEAR_CARD);
    const far = await placeCard(runtime, BELOW_CARD);
    await userEvent.keyboard('{Shift>}{Meta>}[Digit1]{/Meta}{/Shift}');
    await expect.poll(() => cameraOnScreen().zoom, { timeout: 2000 }).toBeLessThan(1);
    const topsOnScreen = (): number =>
      Math.min(...[near, far].map((cardId) => cardElement(cardId).getBoundingClientRect().top));
    await expect
      .poll(topsOnScreen, { timeout: 2000 })
      .toBeGreaterThanOrEqual(TRAFFIC_BAND + FIT_MARGIN);
  });

  test('点小地图空处：那一点落在红绿灯那一条下面那一屏的正中（需求 0191 接 0197）', async () => {
    stubDesktopWindow();
    const { runtime } = await renderWorkbench();
    await placeCard(runtime, NEAR_CARD);
    await placeCard(runtime, FAR_CARD);
    await expect.poll(() => document.querySelector('[data-minimap]')).not.toBeNull();
    const minimap = document.querySelector<HTMLElement>('[data-minimap]');
    if (minimap === null) {
      throw new Error('小地图没画出来');
    }
    await Promise.all(minimap.getAnimations().map((animation) => animation.finished));
    // 跟小地图自己一样换算：所有卡加上眼前这一屏
    const area = canvasArea().getBoundingClientRect();
    const areaSize = { width: area.width, height: area.height };
    const view = screenViewOf(cameraOnScreen(), areaSize, TRAFFIC_BAND);
    const viewport: WorldRect = {
      x: view.camera.x,
      y: view.camera.y,
      w: view.area.width / view.camera.zoom,
      h: view.area.height / view.camera.zoom,
    };
    const cardRects = activeCanvasOf(runtime)
      .getState()
      .cards.map((card) => card.rect);
    const rects = [...cardRects, viewport];
    const projection = minimapProjectionOf(rects, MINIMAP_SIZE);
    const mapped = minimapRectOf(projection, { ...BLANK_POINT, w: 0, h: 0 });
    const position = { x: Math.round(mapped.x), y: Math.round(mapped.y) };
    // 点的位置从内边框算，小地图按外框（含 1 像素的边）算：换算时加上边的宽
    const clicked = worldAtMinimap(projection, {
      x: position.x + minimap.clientLeft,
      y: position.y + minimap.clientTop,
    });
    await userEvent.click(page.elementLocator(minimap), { position });
    const expected = {
      x: area.width / 2,
      y: TRAFFIC_BAND + (area.height - TRAFFIC_BAND) / 2,
    };
    await expect.poll(() => screenPointOf(cameraOnScreen(), clicked).y).toBeCloseTo(expected.y, 0);
    expect(screenPointOf(cameraOnScreen(), clicked).x).toBeCloseTo(expected.x, 0);
  });

  test('镜头跟过去对准一张卡时，卡的标题栏停在红绿灯那一条下面', async () => {
    stubDesktopWindow();
    const { runtime } = await renderWorkbench();
    const near = await placeCard(runtime, { x: 12, y: 300, w: 200, h: 200 });
    const above = await placeCard(runtime, { x: 12, y: -2000, w: 200, h: 200 });
    await userEvent.click(cardElement(near), { position: { x: 100, y: 100 } });
    await userEvent.keyboard('{Meta>}[[{/Meta}');
    await expect
      .poll(() => cardElement(above).getBoundingClientRect().top)
      .toBeGreaterThanOrEqual(TRAFFIC_BAND);
  });
});
