import '@openatelier/ui/theme.css';
import { createClientRoot, startWorkbench, type GridRect } from '@openatelier/client-core';
import { defineCardType, type CardId } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { pressAndDrag } from '../pointer-testing.ts';
import { CARD_GAP, GRID_PAD } from './grid-geometry.ts';
import {
  activeCanvasOf,
  canvasViewport,
  cardElement,
  cardLocator,
  cardStateOf,
  cellCenter,
  placeCard,
  renderWorkbench,
  setCardStatus,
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

function gridDots(): HTMLElement {
  const dots = document.querySelector<HTMLElement>('[data-grid-dots]');
  if (dots === null) {
    throw new Error('画布上没有网格点那一层');
  }
  return dots;
}

/** 某个点上压在最上面的是哪张卡。 */
function cardIdAtPoint(point: { x: number; y: number }): string | null {
  const element = document.elementFromPoint(point.x, point.y);
  return element?.closest('[data-card-id]')?.getAttribute('data-card-id') ?? null;
}

function cardCenter(cardId: CardId): { x: number; y: number } {
  const box = cardElement(cardId).getBoundingClientRect();
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
}

/** 某一层卡片在第几层：z-index 越大越在上面。 */
function layerOrder(label: string): number {
  return Number(getComputedStyle(page.getByLabelText(label).element()).zIndex);
}

function areaBox(): DOMRect {
  return page.getByRole('region', { name: '画布' }).element().getBoundingClientRect();
}

describe('右键画布空白处新建卡片', () => {
  test('菜单列出已登记的卡片类型；选一种后新卡盖住右键点的那一格', async () => {
    const { runtime } = await renderWorkbench();
    await placeCard(runtime, SMALL_CARD);
    await rightClickCell(20, 10);
    await expect.element(newCardMenu).toBeInTheDocument();
    await userEvent.click(page.getByRole('menuitem', { name: '便签' }));
    await expect.poll(() => activeCanvasOf(runtime).getState().cards).toHaveLength(2);
    const created = activeCanvasOf(runtime).getState().cards[1];
    if (created?.status !== 'normal') {
      throw new Error('新建的卡该是普通卡');
    }
    const { rect } = created;
    expect(rect).toMatchObject({ w: 6, h: 6 });
    const isCoveringColumn = rect.col <= 20 && rect.col + rect.w > 20;
    const isCoveringRow = rect.row <= 10 && rect.row + rect.h > 10;
    expect(isCoveringColumn && isCoveringRow).toBe(true);
    await expect.poll(() => cards.elements()).toHaveLength(2);
  });

  test('画布上第一张卡也按卡片类型想要的大小摆，照样能拖、有缩放把手', async () => {
    const { runtime } = await renderWorkbench();
    await rightClickCell(3, 3);
    await userEvent.click(page.getByRole('menuitem', { name: '便签' }));
    await expect.poll(() => activeCanvasOf(runtime).getState().cards).toHaveLength(1);
    expect(activeCanvasOf(runtime).getState().cards[0]).toMatchObject({
      status: 'normal',
      rect: { w: 6, h: 6 },
    });
    const card = cards.element();
    expect(card.getAttribute('data-movable')).toBe('true');
    expect(card.querySelectorAll('[data-edge]')).toHaveLength(8);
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
  test('卡片按网格摆：四周留半个间距，相邻两卡之间隔一个间距', async () => {
    const { runtime } = await renderWorkbench();
    const first = await placeCard(runtime, { col: 1, row: 2, w: 6, h: 4 });
    const second = await placeCard(runtime, { col: 7, row: 2, w: 5, h: 3 });
    const firstBox = cardLocator(first).element().getBoundingClientRect();
    const secondBox = cardLocator(second).element().getBoundingClientRect();
    const areaLeft = canvasViewport().getBoundingClientRect().left;
    expect(firstBox.left - areaLeft).toBe(CARD_GAP + TEST_GRID.colPx);
    expect(firstBox.top).toBe(CARD_GAP + 2 * TEST_GRID.rowPx);
    expect(firstBox.width).toBe(6 * TEST_GRID.colPx - CARD_GAP);
    expect(firstBox.height).toBe(4 * TEST_GRID.rowPx - CARD_GAP);
    expect(secondBox.left - firstBox.right).toBe(CARD_GAP);
    expect(secondBox.height).toBe(3 * TEST_GRID.rowPx - CARD_GAP);
  });
});

describe('三层卡片', () => {
  test('固定的卡钉在屏幕上：滚动画布时它一动不动，普通卡从它下面划过去', async () => {
    const { runtime } = await renderWorkbench();
    const near = await placeCard(runtime, SMALL_CARD);
    const pinned = await placeCard(runtime, { col: 10, row: 0, w: 8, h: 8 });
    const far = await placeCard(runtime, { col: 20, row: 0, w: 8, h: 8 });
    await setCardStatus(runtime, pinned, { status: 'pinned' });
    const pinnedArea = page.getByLabelText('固定的卡片');
    await expect.poll(() => pinnedArea.element().contains(cardElement(pinned))).toBe(true);
    const pinnedLeft = cardElement(pinned).getBoundingClientRect().left;
    const nearLeft = cardElement(near).getBoundingClientRect().left;
    canvasViewport().scrollLeft = 10 * TEST_GRID.colPx;
    // 画布往右滚 10 列：普通卡在屏幕上左移 10 列，第 20 列那张正好滑到固定卡底下
    await expect
      .poll(() => cardElement(near).getBoundingClientRect().left)
      .toBe(nearLeft - 10 * TEST_GRID.colPx);
    expect(cardElement(pinned).getBoundingClientRect().left).toBe(pinnedLeft);
    expect(cardElement(far).getBoundingClientRect().left).toBe(pinnedLeft);
    expect(cardIdAtPoint(cardCenter(pinned))).toBe(pinned);
  });

  test('悬浮的卡按比例摆在画布区里，盖在固定卡和普通卡上面', async () => {
    const { runtime } = await renderWorkbench();
    const normal = await placeCard(runtime, SMALL_CARD);
    const pinned = await placeCard(runtime, { col: 10, row: 0, w: 8, h: 8 });
    const floating = await placeCard(runtime, { col: 20, row: 0, w: 8, h: 8 });
    await setCardStatus(runtime, pinned, { status: 'pinned' });
    await setCardStatus(runtime, floating, {
      status: 'floating',
      box: { left: 0, top: 0, width: 0.5, height: 0.5 },
    });
    const floatArea = page.getByLabelText('悬浮的卡片');
    await expect.poll(() => floatArea.element().contains(cardElement(floating))).toBe(true);
    await expect
      .poll(() => Math.round(cardElement(floating).getBoundingClientRect().width))
      .toBe(Math.round(areaBox().width / 2));
    const box = cardElement(floating).getBoundingClientRect();
    expect(Math.round(box.left - areaBox().left)).toBe(0);
    expect(cardIdAtPoint({ x: box.left + 2, y: box.top + 2 })).toBe(floating);
    expect(cardIdAtPoint(cardCenter(normal))).toBe(floating);
    expect(cardIdAtPoint({ x: box.right - 2, y: box.bottom - 2 })).toBe(floating);
    expect(cardElement(pinned).getBoundingClientRect().left).toBeGreaterThan(box.left);
  });

  test('悬浮的卡跟着画布区一起缩放：窗口变窄，它占的比例不变', async () => {
    const { runtime } = await renderWorkbench();
    const card = await placeCard(runtime, SMALL_CARD);
    await setCardStatus(runtime, card, {
      status: 'floating',
      box: { left: 0.25, top: 0, width: 0.5, height: 0.5 },
    });
    await expect
      .poll(() => Math.round(cardElement(card).getBoundingClientRect().width))
      .toBe(Math.round(areaBox().width / 2));
    await page.viewport(820, 648);
    await expect
      .poll(() => Math.round(cardElement(card).getBoundingClientRect().width))
      .toBe(Math.round(areaBox().width / 2));
    expect(Math.round(cardElement(card).getBoundingClientRect().left - areaBox().left)).toBe(
      Math.round(areaBox().width / 4),
    );
  });
});

describe('谁盖住谁', () => {
  test('层级从下到上是普通、固定、悬浮；放大的卡所在那一层整个抬到最上面', async () => {
    const { runtime } = await renderWorkbench();
    const normal = await placeCard(runtime, SMALL_CARD);
    const floating = await placeCard(runtime, { col: 10, row: 0, w: 8, h: 8 });
    await setCardStatus(runtime, floating, {
      status: 'floating',
      box: { left: 0.5, top: 0, width: 0.3, height: 0.5 },
    });
    const scrollLayer = canvasViewport();
    expect(Number(getComputedStyle(scrollLayer).zIndex)).toBeLessThan(layerOrder('固定的卡片'));
    expect(layerOrder('固定的卡片')).toBeLessThan(layerOrder('悬浮的卡片'));
    await userEvent.click(cardLocator(normal).getByRole('button', { name: '放大' }));
    await expect.poll(() => activeCanvasOf(runtime).getState().maximizedCardId).toBe(normal);
    expect(Number(getComputedStyle(scrollLayer).zIndex)).toBeGreaterThan(layerOrder('悬浮的卡片'));
    expect(cardElement(floating).getAttribute('data-hidden')).toBe('true');
  });
});

describe('网格点', () => {
  test('平时看不见；点按半格画，正好落在格线交点和格子中心上', async () => {
    const { runtime } = await renderWorkbench();
    await placeCard(runtime, SMALL_CARD);
    const dots = gridDots();
    expect(dots.getAttribute('data-visible')).toBe('false');
    expect(getComputedStyle(dots).opacity).toBe('0');
    expect(dots.style.backgroundSize).toBe(`${TEST_GRID.colPx / 2}px ${TEST_GRID.rowPx / 2}px`);
    expect(dots.style.backgroundPosition).toBe(
      `${GRID_PAD - TEST_GRID.colPx / 4}px ${GRID_PAD - TEST_GRID.rowPx / 4}px`,
    );
    expect(getComputedStyle(dots).backgroundImage).toContain('radial-gradient');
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
    // 画布右边永远留出一屏，滚过去之后画布会变宽；期望值要按点下去那一刻的宽度算，不能点完再读
    const middle = viewport.scrollWidth / 2 - viewport.clientWidth / 2;
    await userEvent.click(minimap, { position: { x: track.width / 2, y: track.height / 2 } });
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
