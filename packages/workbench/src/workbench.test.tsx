import '@openatelier/ui/theme.css';
import { describe, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { CARD_GAP } from '@openatelier/client-core';
import { firstCanvasOf } from './canvases/first-canvas.ts';
import { CANVAS_ICONS } from './canvases/canvas-icons.ts';
import {
  activeCanvasIdOf,
  cardElement,
  FRAME,
  placeCard,
  renderWorkbench,
  TEST_GRID,
} from './testing.tsx';

const HALF = 2;
// One Dark Pro Flat 的外框 #21252b 和卡片 #282c34；画布区比外框深一档 #1b1e23，内边线 #2a2e36
const FRAME_RGB = 'rgb(33, 37, 43)';
const ISLAND_RGB = 'rgb(40, 44, 52)';
const CANVAS_RGB = 'rgb(27, 30, 35)';
const CANVAS_EDGE_RGB = 'rgb(42, 46, 54)';
const CARD_BORDER_RGB = 'rgb(47, 51, 59)';
const CANVAS_RADIUS = '10px';
// 红灯、顶栏小方块的圆心都在这条竖线上
const ICON_AXIS_X = 24;
// 图标画在 24 的画布上，线宽按屏幕像素算：20 像素以下 1.25
const ICON_VIEWBOX = 24;
const STROKE_PX = 1.25;
const TITLE_MAX_PX = 280;

function canvasArea(): Element {
  return page.getByRole('region', { name: '画布' }).element();
}

function frameOf(container: HTMLElement): HTMLElement {
  const frame = container.firstElementChild;
  if (!(frame instanceof HTMLElement)) {
    throw new Error('没找到窗口外框');
  }
  return frame;
}

const island = page.getByRole('toolbar', { name: '浮岛' });
const islandCanvasButton = island.getByRole('button', { name: '画布列表' });

function centerX(element: Element | null | undefined): number | undefined {
  const box = element?.getBoundingClientRect();
  return box === undefined ? undefined : box.left + box.width / HALF;
}

/** 图标在屏幕上画出来的线有多粗：属性里的线宽是 24 画布上的，按图标实际大小换算。 */
function renderedStrokeOf(icon: Element): number {
  const width = icon.getBoundingClientRect().width;
  return (Number.parseFloat(getComputedStyle(icon).strokeWidth) * width) / ICON_VIEWBOX;
}

describe('整个工作台', () => {
  test('首次打开：浮岛写着「画布 1」，中间是空画布和提示；左边没有窄条，画布区在顶栏下面、左右各离窗口 6，往下铺到窗口底（需求 0195、0196）', async () => {
    const { runtime } = await renderWorkbench();
    await expect.element(islandCanvasButton).toHaveTextContent('画布 1');
    expect(page.getByRole('navigation', { name: '画布列表' }).elements()).toEqual([]);
    await expect
      .element(page.getByRole('region', { name: '画布' }))
      .toMatchTextContent('画布上还没有卡片：在空白处点右键新增');
    expect(runtime.canvasList.getState().canvases).toHaveLength(1);
    const areaBox = canvasArea().getBoundingClientRect();
    expect(areaBox).toMatchObject({
      left: FRAME.sideGap,
      top: FRAME.titlebarHeight,
      right: window.innerWidth - FRAME.sideGap,
      bottom: window.innerHeight,
    });
  });

  test('画布区比外框深一档，圆角 10，一圈淡淡的内边线压在所有层上面', async () => {
    await renderWorkbench();
    const area = canvasArea();
    const areaStyle = getComputedStyle(area);
    expect(areaStyle.backgroundColor).toBe(CANVAS_RGB);
    expect(areaStyle.borderTopLeftRadius).toBe(CANVAS_RADIUS);
    expect(areaStyle.overflow).toBe('hidden');
    const edge = getComputedStyle(area, '::after');
    expect(edge.boxShadow).toContain(CANVAS_EDGE_RGB);
    expect(edge.pointerEvents).toBe('none');
    const highestLayer = Math.max(
      ...[...area.children].map((layer) => Number(getComputedStyle(layer).zIndex) || 0),
    );
    expect(Number(edge.zIndex)).toBeGreaterThan(highestLayer);
  });

  test('卡片的底色是 One Dark Pro Flat 的 #282c34，比外框 #21252b 亮；边框 #2f333b 在深色画布区上看得清', async () => {
    const { runtime, container } = await renderWorkbench();
    const cardId = await placeCard(runtime, { x: 12, y: 12, w: 228, h: 308 });
    const cardInner = cardElement(cardId).firstElementChild;
    if (!(cardInner instanceof HTMLElement)) {
      throw new Error('卡片没有内层');
    }
    expect(getComputedStyle(cardInner).backgroundColor).toBe(ISLAND_RGB);
    expect(getComputedStyle(cardInner).borderTopColor).toBe(CARD_BORDER_RGB);
    expect(getComputedStyle(frameOf(container)).backgroundColor).toBe(FRAME_RGB);
  });

  test('窗口外框左上角叠一片 600×300 的蓝色径向渐变', async () => {
    const { container } = await renderWorkbench();
    const frameStyle = getComputedStyle(frameOf(container));
    expect(frameStyle.backgroundImage).toMatch(/^radial-gradient\(600px 300px at 0px 0px, /);
  });

  test('图标的线宽按屏幕像素算：浮岛和卡片标题栏的小图标都是 1.25', async () => {
    const { runtime } = await renderWorkbench();
    const cardId = await placeCard(runtime, { x: 12, y: 12, w: 228, h: 308 });
    const islandIcon = island.getByRole('button', { name: '设置' }).element().querySelector('svg');
    const cardIcon = cardElement(cardId).querySelector('[data-card-header] svg');
    if (islandIcon === null || cardIcon === null) {
      throw new Error('有个地方没画图标');
    }
    expect(renderedStrokeOf(islandIcon)).toBeCloseTo(STROKE_PX);
    expect(renderedStrokeOf(cardIcon)).toBeCloseTo(STROKE_PX);
  });

  test('画布区一屏是 32 列、16 行：测试窗口里一列 30 像素、一行 40 像素，插件给的格子按它换成像素', async () => {
    await renderWorkbench();
    const areaBox = canvasArea().getBoundingClientRect();
    expect((areaBox.width - CARD_GAP) / 32).toBe(TEST_GRID.colPx);
    expect((areaBox.height - CARD_GAP) / 16).toBe(TEST_GRID.rowPx);
  });

  test('顶栏 40 像素高、横跨整个窗口、整条拖动窗口；里面只有当前画布的图标和名字', async () => {
    const { runtime } = await renderWorkbench();
    const titlebar = page.getByRole('banner');
    expect(titlebar.element().getBoundingClientRect()).toMatchObject({
      top: 0,
      left: 0,
      width: window.innerWidth,
      height: FRAME.titlebarHeight,
    });
    const titlebarStyle = getComputedStyle(titlebar.element());
    const region =
      titlebarStyle.getPropertyValue('app-region') ||
      titlebarStyle.getPropertyValue('-webkit-app-region');
    expect(region).toBe('drag');
    await expect.element(titlebar).toMatchTextContent(/^画布 1$/);
    expect(titlebar.getByRole('button').elements()).toEqual([]);
    await runtime.canvasList.dispatch('createCanvas', { name: '第二张', icon: 'code' });
    await expect.element(titlebar).toMatchTextContent(/^第二张$/);
  });

  test('浏览器页面里没有红绿灯：顶栏小方块的圆心在 x=24', async () => {
    await renderWorkbench();
    const tile = page.getByRole('banner').element().querySelector('[data-canvas-title] > span');
    expect(centerX(tile)).toBe(ICON_AXIS_X);
  });

  test('画布名太长时顶栏省略后半截，最宽 280', async () => {
    const { runtime } = await renderWorkbench();
    const longName = '一个名字特别特别长、长到顶栏怎么也放不下、只好把后半截省略掉的画布'.repeat(2);
    await runtime.canvasList.dispatch('createCanvas', { name: longName, icon: 'code' });
    const title = page.getByRole('banner').element().querySelector('[data-canvas-title]');
    const name = title?.lastElementChild;
    await expect.poll(() => name?.textContent).toBe(longName);
    expect(title?.getBoundingClientRect().width).toBeLessThanOrEqual(TITLE_MAX_PX);
    if (name === null || name === undefined) {
      throw new Error('顶栏里没有画布名');
    }
    expect(name.scrollWidth).toBeGreaterThan(name.clientWidth);
  });

  test('英文环境下外壳文案用英文', async () => {
    await renderWorkbench({ locale: 'en' });
    await expect.element(page.getByRole('button', { name: 'Canvases' })).toBeInTheDocument();
    await expect
      .element(page.getByRole('region', { name: 'Canvas' }))
      .toMatchTextContent('This canvas is empty. Right-click to add a card.');
    await expect
      .element(page.getByRole('toolbar', { name: 'Island' }))
      .toMatchTextContent(/^画布 10100%$/);
  });

  test('删掉最后一张画布：顶栏空着，浮岛只剩画布（写「没有画布」）和设置，画布区还是那块圆角区域，写着「还没有画布」和「新建画布」；点它建「画布 1」并切过去', async () => {
    const { runtime } = await renderWorkbench();
    await runtime.canvasList.dispatch('deleteCanvas', { canvasId: activeCanvasIdOf(runtime) });
    const area = page.getByRole('region', { name: '画布' });
    await expect.element(area).toMatchTextContent(/^还没有画布新建画布$/);
    expect(page.getByRole('banner').element().textContent).toBe('');
    await expect.element(island).toMatchTextContent(/^没有画布$/);
    expect(
      island
        .getByRole('button')
        .elements()
        .map((button) => button.getAttribute('aria-label')),
    ).toEqual(['画布列表', '设置']);
    expect(area.element().getBoundingClientRect().bottom).toBe(window.innerHeight);
    expect(getComputedStyle(area.element()).backgroundColor).toBe(CANVAS_RGB);
    await userEvent.click(area.getByRole('button', { name: '新建画布' }));
    await expect.element(islandCanvasButton).toHaveTextContent('画布 1');
    expect(runtime.canvasList.getState().canvases).toEqual([
      expect.objectContaining({ name: '画布 1', icon: CANVAS_ICONS[0] }),
    ]);
    await expect.element(area).toMatchTextContent('画布上还没有卡片：在空白处点右键新增');
  });

  test('一张画布都没有时从浮岛的画布列表照常新建，新画布成为当前画布', async () => {
    const { runtime } = await renderWorkbench();
    await runtime.canvasList.dispatch('deleteCanvas', { canvasId: activeCanvasIdOf(runtime) });
    await userEvent.click(islandCanvasButton);
    await userEvent.click(
      page.getByRole('dialog', { name: '画布列表' }).getByRole('button', { name: '新建画布' }),
    );
    await userEvent.fill(page.getByRole('textbox', { name: '名字' }), '重新开始');
    await userEvent.keyboard('{Enter}');
    await expect.element(islandCanvasButton).toHaveTextContent('重新开始');
  });

  test('首次打开时预置的那张画布叫「主页」、用主页图标，名字跟着语言走', () => {
    expect(firstCanvasOf('zh-CN')).toEqual({ name: '主页', icon: 'house' });
    expect(firstCanvasOf('en')).toEqual({ name: 'Home', icon: 'house' });
  });
});
