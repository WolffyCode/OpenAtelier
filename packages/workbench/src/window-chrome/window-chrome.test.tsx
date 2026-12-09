import '@openatelier/ui/theme.css';
import { CARD_GAP } from '@openatelier/client-core';
import { GRID_ROWS } from '@openatelier/sdk';
import { afterEach, describe, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import {
  activeCanvasOf,
  cardElement,
  coveredCornersOf,
  placeCard,
  renderWorkbench,
} from '../testing.tsx';
import { TRAFFIC_BAND, TRAFFIC_CHIP, TRAFFIC_CHIP_CORNER } from './traffic-chip.ts';
import { appRegionOf, stubDesktopWindow } from './window-chrome-testing.ts';

const PLACEMENT_KEY = 'openatelier.workbench/island-placement';
const CHIP_SELECTOR = '[data-window-chip]';
const STRIP_SELECTOR = '[data-window-drag-strip]';
const STRIP_HEIGHT = 8;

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

  test('开着设置时设置页顶上让开红绿灯那一条：设置页从 56 开始，四个角都点得到，不被红绿灯那块和浮岛盖住', async () => {
    // 浮岛在默认的右下角：顶上只有红绿灯那一条要让
    stubDesktopWindow();
    const { runtime } = await renderWorkbench();
    runtime.settings.toggle();
    const settingsRegion = page.getByRole('region', { name: '设置' });
    await expect.element(settingsRegion).toBeVisible();
    await expect
      .poll(() => settingsRegion.element().getBoundingClientRect().top)
      .toBeGreaterThanOrEqual(TRAFFIC_BAND);
    await expect.poll(() => coveredCornersOf(settingsRegion.element())).toEqual([]);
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
