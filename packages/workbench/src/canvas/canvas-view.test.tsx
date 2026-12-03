import '@openatelier/ui/theme.css';
import { createClientRoot, startWorkbench, type GridRect } from '@openatelier/client-core';
import { defineCardType } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { pressAndDrag } from '../pointer-testing.ts';
import {
  activeCanvasOf,
  canvasViewport,
  cardLocator,
  cardStateOf,
  cellCenter,
  placeCard,
  renderWorkbench,
  TEST_GRID,
} from '../testing.tsx';

const SMALL_CARD: GridRect = { col: 0, row: 0, w: 8, h: 8 };
const EMPTY_HINT = '画布上还没有卡片：在空白处点右键新建';
const newCardMenu = page.getByRole('menu', { name: '新建卡片' });
const toast = page.getByRole('status');
const cards = page.getByRole('group');
const minimap = page.getByRole('scrollbar', { name: '整张画布：点或拖动来滚动' });

function scrollContent(): Element {
  const content = canvasViewport().firstElementChild;
  if (content === null) {
    throw new Error('画布里没有内容层');
  }
  return content;
}

/** 在滚动画布第 `col` 列、第 `row` 行那一格上点右键。 */
async function rightClickCell(col: number, row: number): Promise<void> {
  const content = scrollContent();
  const point = cellCenter(col, row);
  const box = content.getBoundingClientRect();
  await userEvent.click(content, {
    button: 'right',
    position: { x: point.x - box.left, y: point.y - box.top },
  });
}

function fireWheel(target: Element, init: WheelEventInit): WheelEvent {
  const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
}

function isMinimapShown(): string | null | undefined {
  return minimap.element().parentElement?.getAttribute('data-visible');
}

describe('右键画布空白处新建卡片', () => {
  test('菜单列出已登记的卡片类型；选一种后新卡盖住右键点的那一格', async () => {
    const { runtime } = await renderWorkbench();
    await placeCard(runtime, SMALL_CARD);
    await rightClickCell(20, 10);
    await expect.element(newCardMenu).toBeInTheDocument();
    await userEvent.click(page.getByRole('menuitem', { name: '便签' }));
    await expect.poll(() => activeCanvasOf(runtime).getState().cards).toHaveLength(2);
    const rect = activeCanvasOf(runtime).getState().cards[1]?.rect;
    expect(rect).toMatchObject({ w: 6, h: 6 });
    const isCoveringColumn = rect !== undefined && rect.col <= 20 && rect.col + rect.w > 20;
    const isCoveringRow = rect !== undefined && rect.row <= 10 && rect.row + rect.h > 10;
    expect(isCoveringColumn && isCoveringRow).toBe(true);
    await expect.poll(() => cards.elements()).toHaveLength(2);
  });

  test('画布上第一张卡铺满这一屏，不能拖、也没有缩放把手', async () => {
    const { runtime } = await renderWorkbench();
    await rightClickCell(3, 3);
    await userEvent.click(page.getByRole('menuitem', { name: '便签' }));
    await expect.poll(() => activeCanvasOf(runtime).getState().cards).toHaveLength(1);
    expect(activeCanvasOf(runtime).getState().cards[0]?.rect).toEqual({
      col: 0,
      row: 0,
      w: 32,
      h: 16,
    });
    const card = cards.element();
    expect(card.getAttribute('data-movable')).toBe('false');
    expect(card.querySelectorAll('[data-edge]')).toHaveLength(0);
    expect(page.getByText(EMPTY_HINT).elements()).toHaveLength(0);
  });

  test('一种卡片类型都没登记时，菜单里写着「还没有可用的卡片」，点不了', async () => {
    const runtime = await startWorkbench({
      root: createClientRoot(),
      firstCanvas: { name: '画布 1', icon: 'layout-dashboard' },
    });
    await renderWorkbench({ runtime });
    await rightClickCell(3, 3);
    await expect.element(page.getByRole('menuitem', { name: '还没有可用的卡片' })).toBeDisabled();
    expect(activeCanvasOf(runtime).getState().cards).toHaveLength(0);
  });

  test('卡片类型指向的组件没登记时，新建失败并在底部提示原因', async () => {
    const { runtime } = await renderWorkbench();
    runtime.cardTypes.register(
      defineCardType({
        id: 'openatelier.test/orphan',
        title: '没有组件',
        icon: 'square',
        defaultSize: { w: 6, h: 6 },
        component: 'openatelier.test/nobody',
      }),
    );
    await rightClickCell(3, 3);
    await userEvent.click(page.getByRole('menuitem', { name: '没有组件' }));
    await expect.element(toast).toMatchTextContent(/^操作没成功：.*openatelier\.test\/nobody/);
    expect(activeCanvasOf(runtime).getState().cards).toHaveLength(0);
  });

  test('在卡片上点右键不弹「新建卡片」', async () => {
    const { runtime } = await renderWorkbench();
    const cardId = await placeCard(runtime, SMALL_CARD);
    await userEvent.click(cardLocator(cardId).getByRole('textbox'), { button: 'right' });
    expect(newCardMenu.elements()).toHaveLength(0);
  });
});

describe('卡片在网格上的位置', () => {
  test('卡片按网格摆：四周留半个间距，相邻两卡之间隔 8 像素', async () => {
    const { runtime } = await renderWorkbench();
    const first = await placeCard(runtime, { col: 1, row: 2, w: 6, h: 4 });
    const second = await placeCard(runtime, { col: 7, row: 2, w: 5, h: 3 });
    const firstBox = cardLocator(first).element().getBoundingClientRect();
    const secondBox = cardLocator(second).element().getBoundingClientRect();
    const areaLeft = canvasViewport().getBoundingClientRect().left;
    expect(firstBox.left - areaLeft).toBe(8 + TEST_GRID.colPx);
    expect(firstBox.top).toBe(8 + 2 * TEST_GRID.rowPx);
    expect(firstBox.width).toBe(6 * TEST_GRID.colPx - 8);
    expect(firstBox.height).toBe(4 * TEST_GRID.rowPx - 8);
    expect(secondBox.left - firstBox.right).toBe(8);
    expect(secondBox.height).toBe(3 * TEST_GRID.rowPx - 8);
  });
});

describe('横向滚动', () => {
  test('鼠标滚轮竖着滚变成画布横滚；横着滚的不管，交给浏览器', async () => {
    const { runtime } = await renderWorkbench();
    await placeCard(runtime, SMALL_CARD);
    const viewport = canvasViewport();
    const vertical = fireWheel(scrollContent(), { deltaY: 120 });
    expect(vertical.defaultPrevented).toBe(true);
    expect(viewport.scrollLeft).toBe(120);
    const horizontal = fireWheel(scrollContent(), { deltaX: 90, deltaY: 10 });
    expect(horizontal.defaultPrevented).toBe(false);
    expect(viewport.scrollLeft).toBe(120);
  });

  test('指针下的卡片内容还能竖着滚时滚内容，滚不动了转成横滚；按住 Shift 总是横滚', async () => {
    const { runtime } = await renderWorkbench();
    const cardId = await placeCard(runtime, SMALL_CARD);
    await placeCard(runtime, { col: 10, row: 0, w: 6, h: 6 });
    const textBox = cardLocator(cardId).getByRole('textbox');
    const lines = Array.from({ length: 60 }, (_, line) => `第 ${line} 行`);
    await userEvent.fill(textBox, lines.join('\n'));
    const textArea = textBox.element();
    textArea.scrollTop = 0;
    const viewport = canvasViewport();
    const contentScroll = fireWheel(textArea, { deltaY: 100 });
    expect(contentScroll.defaultPrevented).toBe(false);
    expect(viewport.scrollLeft).toBe(0);
    const shiftScroll = fireWheel(textArea, { deltaY: 100, shiftKey: true });
    expect(shiftScroll.defaultPrevented).toBe(true);
    expect(viewport.scrollLeft).toBe(100);
    const upAtTop = fireWheel(textArea, { deltaY: -60 });
    expect(upAtTop.defaultPrevented).toBe(true);
    expect(viewport.scrollLeft).toBe(40);
  });

  test('按住画布空白处拖动平移画布；拖动中按 Esc 回到原来的位置', async () => {
    const { runtime } = await renderWorkbench();
    await placeCard(runtime, SMALL_CARD);
    const viewport = canvasViewport();
    const from = cellCenter(20, 8);
    pressAndDrag(scrollContent(), from, { x: from.x - 150, y: from.y });
    expect(viewport.scrollLeft).toBe(150);
    await userEvent.keyboard('{Escape}');
    expect(viewport.scrollLeft).toBe(0);
  });

  test('在卡片上按下拖动不平移画布', async () => {
    const { runtime } = await renderWorkbench();
    const cardId = await placeCard(runtime, SMALL_CARD);
    await placeCard(runtime, { col: 10, row: 0, w: 6, h: 6 });
    const textArea = cardLocator(cardId).getByRole('textbox').element();
    const box = textArea.getBoundingClientRect();
    pressAndDrag(textArea, { x: box.left + 5, y: box.top + 5 }, { x: box.left - 100, y: box.top });
    expect(canvasViewport().scrollLeft).toBe(0);
  });

  test('滚动停下后把位置记进画布模型；切到别的画布再切回来，卡片和滚动位置都还原', async () => {
    const { runtime } = await renderWorkbench();
    const firstCanvasId = runtime.canvasList.getState().activeCanvasId;
    await placeCard(runtime, SMALL_CARD);
    await placeCard(runtime, { col: 40, row: 0, w: 6, h: 6 });
    canvasViewport().scrollLeft = 10 * TEST_GRID.colPx;
    await expect.poll(() => activeCanvasOf(runtime).getState().scrollCol).toBe(10);
    await runtime.canvasList.dispatch('createCanvas', { name: '设计', icon: 'palette' });
    await expect.element(page.getByText(EMPTY_HINT)).toBeVisible();
    expect(cards.elements()).toHaveLength(0);
    await userEvent.click(page.getByRole('button', { name: '画布 1' }));
    await expect.poll(() => cards.elements()).toHaveLength(2);
    expect(runtime.canvasList.getState().activeCanvasId).toBe(firstCanvasId);
    expect(canvasViewport().scrollLeft).toBe(10 * TEST_GRID.colPx);
  });
});

describe('视口外的卡暂停', () => {
  test('视口外的卡的页签模型暂停、不挂视图；滚过去以后恢复，离开视口的卡暂停', async () => {
    const { runtime } = await renderWorkbench();
    const near = await placeCard(runtime, SMALL_CARD);
    const far = await placeCard(runtime, { col: 50, row: 0, w: 6, h: 6 });
    const nearTab = cardStateOf(runtime, near).activeTabId;
    const farTab = cardStateOf(runtime, far).activeTabId;
    await expect.poll(() => runtime.isTabActive(nearTab)).toBe(true);
    expect(runtime.isTabActive(farTab)).toBe(false);
    expect(cardLocator(far).getByRole('textbox').elements()).toHaveLength(0);
    canvasViewport().scrollLeft = 30 * TEST_GRID.colPx;
    await expect.poll(() => runtime.isTabActive(farTab)).toBe(true);
    expect(runtime.isTabActive(nearTab)).toBe(false);
    await expect.element(cardLocator(far).getByRole('textbox')).toBeInTheDocument();
  });
});

describe('缩略滚动条', () => {
  test('滚动时浮出来，画着每张卡的位置；停下约 0.9 秒后隐去', async () => {
    const { runtime } = await renderWorkbench();
    await placeCard(runtime, SMALL_CARD);
    await placeCard(runtime, { col: 10, row: 0, w: 6, h: 6 });
    expect(isMinimapShown()).toBe('false');
    canvasViewport().scrollLeft = 60;
    await expect.poll(isMinimapShown).toBe('true');
    expect(minimap.element().querySelectorAll('i')).toHaveLength(2);
    await expect.element(minimap).toHaveAttribute('aria-valuenow', '60');
    await expect.poll(isMinimapShown, { timeout: 2000 }).toBe('false');
  });

  test('鼠标停在上面时不隐去；点它把画布滚到点的地方，拖动跟着滚；移开后隐去', async () => {
    const { runtime } = await renderWorkbench();
    await placeCard(runtime, SMALL_CARD);
    const viewport = canvasViewport();
    viewport.scrollLeft = 30;
    await expect.poll(isMinimapShown).toBe('true');
    await userEvent.hover(minimap);
    await new Promise((resolve) => setTimeout(resolve, 1100));
    expect(isMinimapShown()).toBe('true');
    const track = minimap.element().getBoundingClientRect();
    await userEvent.click(minimap, { position: { x: track.width / 2, y: track.height / 2 } });
    const middle = viewport.scrollWidth / 2 - viewport.clientWidth / 2;
    expect(Math.abs(viewport.scrollLeft - middle)).toBeLessThanOrEqual(1);
    const trackY = track.top + track.height / 2;
    pressAndDrag(
      minimap.element(),
      { x: track.left + 20, y: trackY },
      { x: track.left, y: trackY },
    );
    expect(viewport.scrollLeft).toBe(0);
    await userEvent.unhover(minimap);
    await expect.poll(isMinimapShown).toBe('false');
  });
});
