import '@openatelier/ui/theme.css';
import { describe, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { CARD_GAP } from '@openatelier/client-core';
import { firstCanvasOf } from './canvases/first-canvas.ts';
import { CANVAS_ICONS } from './canvases/canvas-icons.ts';
import {
  activeCanvasIdOf,
  cardElement,
  placeCard,
  renderWorkbench,
  TEST_GRID,
  startWorkbenchWithLocalHost,
} from './testing.tsx';
import { PLUGINS_TAB_ID } from './settings/system-tabs/plugins-tab.ts';

// 一个插件都没有时空画布正中的话和按钮（需求 0260）
const NO_PLUGINS_HINT = '还没有装插件去装插件';

// One Dark Pro Flat 的卡片 #282c34；画布 #1b1e23
const ISLAND_RGB = 'rgb(40, 44, 52)';
const CANVAS_RGB = 'rgb(27, 30, 35)';
const CARD_BORDER_RGB = 'rgb(47, 51, 59)';
// 图标画在 24 的画布上，线宽按屏幕像素算：20 像素以下 1.25
const ICON_VIEWBOX = 24;
// 甲图标 12～18 像素的线宽（需求 0272）
const STROKE_PX = 1.5;
// 设置页状态栏左右的内边距（canvas.module.css 的 .status）
const STATUS_PADDING_PX = 6;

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

/** 图标在屏幕上画出来的线有多粗：属性里的线宽是 24 画布上的，按图标实际大小换算。 */
function renderedStrokeOf(icon: Element): number {
  const width = icon.getBoundingClientRect().width;
  const line = icon.querySelector('path[stroke-width]');
  return (Number(line?.getAttribute('stroke-width')) * width) / ICON_VIEWBOX;
}

describe('整个工作台', () => {
  test('首次打开：浮岛写着「画布 1」，中间是空画布和提示（一个插件都没有：「还没有装插件」，需求 0260）；没有顶栏、窄条，画布铺满整个窗口（需求 0195、0196、0197）', async () => {
    const { runtime } = await renderWorkbench();
    await expect.element(islandCanvasButton).toHaveTextContent('画布 1');
    expect(page.getByRole('navigation', { name: '画布列表' }).elements()).toEqual([]);
    expect(page.getByRole('banner').elements()).toEqual([]);
    await expect
      .element(page.getByRole('region', { name: '画布' }))
      .toMatchTextContent(NO_PLUGINS_HINT);
    expect(runtime.canvasList.getState().canvases).toHaveLength(1);
    expect(canvasArea().getBoundingClientRect()).toMatchObject({
      left: 0,
      top: 0,
      right: window.innerWidth,
      bottom: window.innerHeight,
    });
  });

  test('画布铺满：不留外框、没有圆角，也没有压在上面的内边线（需求 0197）', async () => {
    const { container } = await renderWorkbench();
    const areaStyle = getComputedStyle(canvasArea());
    expect(areaStyle.backgroundColor).toBe(CANVAS_RGB);
    expect(areaStyle.borderTopLeftRadius).toBe('0px');
    expect(getComputedStyle(canvasArea(), '::after').content).toBe('none');
    expect(getComputedStyle(frameOf(container)).backgroundColor).toBe(CANVAS_RGB);
    expect(getComputedStyle(frameOf(container)).backgroundImage).toBe('none');
  });

  test('卡片的底色是 One Dark Pro Flat 的 #282c34，比画布 #1b1e23 亮；边框 #2f333b 在深色画布上看得清', async () => {
    const { runtime } = await renderWorkbench();
    const cardId = await placeCard(runtime, { x: 12, y: 12, w: 228, h: 308 });
    const cardInner = cardElement(cardId).firstElementChild;
    if (!(cardInner instanceof HTMLElement)) {
      throw new Error('卡片没有内层');
    }
    expect(getComputedStyle(cardInner).backgroundColor).toBe(ISLAND_RGB);
    expect(getComputedStyle(cardInner).borderTopColor).toBe(CARD_BORDER_RGB);
  });

  test('图标的线宽按屏幕像素算：浮岛（完整版 14）和卡片标题栏（简化版 15）的图标都是 1.5', async () => {
    const { runtime } = await renderWorkbench();
    const cardId = await placeCard(runtime, { x: 12, y: 12, w: 228, h: 308 });
    const islandIcon = island
      .getByRole('button', { name: '找卡片' })
      .element()
      .querySelector('svg');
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

  test('开着设置时底下的状态栏排成一行靠右、字是次要色：缩略图和卡数不散在左下角', async () => {
    const { runtime } = await renderWorkbench();
    runtime.settings.toggle();
    const statusBar = page.getByRole('contentinfo', { name: '状态栏' });
    await expect.element(statusBar).toBeVisible();
    const footer = statusBar.element();
    const style = getComputedStyle(footer);
    expect(style.display).toBe('flex');
    expect(style.whiteSpace).toBe('nowrap');
    // 卡数是最后一样，贴着状态栏右边（只隔内边距）
    const cardCount = statusBar.getByText(/张卡$/u).element().getBoundingClientRect();
    expect(cardCount.right).toBeGreaterThan(
      footer.getBoundingClientRect().right - STATUS_PADDING_PX * 2,
    );
  });

  test('英文环境下外壳文案用英文', async () => {
    await renderWorkbench({ locale: 'en' });
    await expect.element(page.getByRole('button', { name: 'Canvases' })).toBeInTheDocument();
    await expect
      .element(page.getByRole('region', { name: 'Canvas' }))
      .toMatchTextContent('No plugins installed yetGet plugins');
    await expect
      .element(page.getByRole('toolbar', { name: 'Island' }))
      .toMatchTextContent(/^画布 10100%$/);
  });

  test('删掉最后一张画布：浮岛只剩画布（写「没有画布」）和设置，画布区写着「还没有画布」和「新建画布」；点它建「画布 1」并切过去', async () => {
    const { runtime } = await renderWorkbench();
    await runtime.canvasList.dispatch('deleteCanvas', { canvasId: activeCanvasIdOf(runtime) });
    const area = page.getByRole('region', { name: '画布' });
    await expect.element(area).toMatchTextContent(/^还没有画布新建画布$/);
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
    await expect.element(area).toMatchTextContent(NO_PLUGINS_HINT);
  });

  test('空画布正中（设计第 7.4 节，验收 1，需求 0260）：一个插件都没有写「还没有装插件」，「去装插件」打开设置的「插件」页签；有插件（列表里装着、停用了也算）就提示右键新增', async () => {
    const { host, runtime } = await startWorkbenchWithLocalHost();
    await renderWorkbench({ runtime });
    const open = vi.spyOn(runtime.settings, 'open').mockResolvedValue();
    const area = page.getByRole('region', { name: '画布' });
    await expect.element(area).toMatchTextContent(NO_PLUGINS_HINT);
    await userEvent.click(area.getByRole('button', { name: '去装插件' }));
    expect(open).toHaveBeenCalledWith(PLUGINS_TAB_ID);
    host.listPlugins([{ id: 'tester.stopped', name: '停着的', state: 'disabled' }]);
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
