import '@openatelier/ui/theme.css';
import { startWorkbench, type GridRect } from '@openatelier/client-core';
import type { CardId } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { centerOf, pressAndDrag, releasePointer } from '../pointer-testing.ts';
import { COUNTER_LABEL, registerTestCards, testCounter } from '../test-cards.tsx';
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
  testWorkbenchOptions,
} from '../testing.tsx';

const SMALL_CARD: GridRect = { col: 0, row: 0, w: 8, h: 8 };
const EMPTY_HINT = '画布上还没有卡片：在空白处点右键新增';
const newCardMenu = page.getByRole('menu', { name: '新增卡片' });
const cards = page.getByRole('group', { name: '这张卡' });
const minimap = page.getByRole('scrollbar', { name: '整张画布：点或拖动来滚动' });
const statusBar = page.getByRole('contentinfo', { name: '状态栏' });
const MINIMAP_SIZE = { width: 180, height: 18 };
// 状态栏窄到放不下列号的窗口宽度（状态栏 560 像素以下收掉列号）
const NARROW_WINDOW_PX = 500;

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

// 画布先滚开一段，往回滚也看得出画布有没有被带动
const CANVAS_SCROLLED_PX = 200;

/** 在便签里写 60 行，竖着放不下。 */
async function fillNoteWithLines(cardId: CardId): Promise<HTMLTextAreaElement> {
  const textBox = cardLocator(cardId).getByRole('textbox');
  const lines = Array.from({ length: 60 }, (_, line) => `第 ${line} 行`);
  await userEvent.fill(textBox, lines.join('\n'));
  const textArea = textBox.element();
  if (!(textArea instanceof HTMLTextAreaElement)) {
    throw new Error('便签里应该是一个多行文字框');
  }
  return textArea;
}

/** 便签不折行，写一行很长的字，横着放不下。 */
async function fillNoteWithLongLine(cardId: CardId): Promise<HTMLTextAreaElement> {
  const textBox = cardLocator(cardId).getByRole('textbox');
  const textArea = textBox.element();
  if (!(textArea instanceof HTMLTextAreaElement)) {
    throw new Error('便签里应该是一个多行文字框');
  }
  textArea.wrap = 'off';
  await userEvent.fill(textBox, '很长的一行字'.repeat(80));
  return textArea;
}

function headerOf(cardId: CardId): Element {
  const header = cardElement(cardId).querySelector('[data-card-header]');
  if (header === null) {
    throw new Error('卡上没有标题栏');
  }
  return header;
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

/** 这张卡的框画没画在页面上（需求 0023：离眼前远的卡不画）。 */
function isDrawn(cardId: CardId): boolean {
  return document.querySelector(`[data-card-id="${cardId}"]`) !== null;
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

describe('右键画布空白处新增卡片', () => {
  test('菜单里只有「新增卡片」一项；点了在右键点的那一格新建一张 8 × 8 的空白卡', async () => {
    const { runtime } = await renderWorkbench();
    await placeCard(runtime, SMALL_CARD);
    await rightClickCell(20, 10);
    await expect.element(newCardMenu).toBeInTheDocument();
    expect(
      newCardMenu
        .getByRole('menuitem')
        .elements()
        .map((item) => item.textContent),
    ).toEqual(['新增卡片']);
    await userEvent.click(page.getByRole('menuitem', { name: '新增卡片' }));
    await expect.poll(() => activeCanvasOf(runtime).getState().cards).toHaveLength(2);
    const created = activeCanvasOf(runtime).getState().cards[1];
    if (created?.status !== 'normal') {
      throw new Error('新建的卡该是普通卡');
    }
    expect(created.tabs).toEqual([{ id: created.activeTabId, kind: 'blank' }]);
    const { rect } = created;
    expect(rect).toMatchObject({ w: 8, h: 8 });
    const isCoveringColumn = rect.col <= 20 && rect.col + rect.w > 20;
    const isCoveringRow = rect.row <= 10 && rect.row + rect.h > 10;
    expect(isCoveringColumn && isCoveringRow).toBe(true);
    await expect
      .element(cardLocator(created.id).getByRole('group', { name: '选一种卡片' }))
      .toBeInTheDocument();
  });

  test('画布上第一张卡也是 8 × 8 的空白卡，照样能拖、有缩放把手', async () => {
    const { runtime } = await renderWorkbench();
    await rightClickCell(3, 3);
    await userEvent.click(page.getByRole('menuitem', { name: '新增卡片' }));
    await expect.poll(() => activeCanvasOf(runtime).getState().cards).toHaveLength(1);
    expect(activeCanvasOf(runtime).getState().cards[0]).toMatchObject({
      status: 'normal',
      rect: { w: 8, h: 8 },
    });
    const card = cards.element();
    expect(card.getAttribute('data-movable')).toBe('true');
    expect(card.querySelectorAll('[data-edge]')).toHaveLength(8);
    expect(page.getByText(EMPTY_HINT).elements()).toHaveLength(0);
  });

  test('一种卡片类型都没登记时照样能新增，空白卡里写着「还没有可用的卡片」', async () => {
    const runtime = await startWorkbench(testWorkbenchOptions());
    await renderWorkbench({ runtime });
    await rightClickCell(3, 3);
    await userEvent.click(page.getByRole('menuitem', { name: '新增卡片' }));
    await expect.element(cards.getByText('还没有可用的卡片')).toBeInTheDocument();
    expect(activeCanvasOf(runtime).getState().cards).toHaveLength(1);
  });

  test('在卡片上点右键不弹「新增卡片」', async () => {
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
    const viewportBox = canvasViewport().getBoundingClientRect();
    expect(firstBox.left - viewportBox.left).toBe(CARD_GAP + TEST_GRID.colPx);
    expect(firstBox.top - viewportBox.top).toBe(CARD_GAP + 2 * TEST_GRID.rowPx);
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
  test('没按 Shift、不在拖动：空白处、标题栏上竖着滚、触控板横扫，画布都不动（需求 0082）', async () => {
    const { runtime } = await renderWorkbench();
    const cardId = await placeCard(runtime, SMALL_CARD);
    await placeCard(runtime, { col: 40, row: 0, w: 6, h: 6 });
    const viewport = canvasViewport();
    const vertical = fireWheel(scrollContent(), { deltaY: 120 });
    expect(vertical.defaultPrevented).toBe(true);
    const swipe = fireWheel(scrollContent(), { deltaX: 90, deltaY: 10 });
    expect(swipe.defaultPrevented).toBe(true);
    fireWheel(headerOf(cardId), { deltaY: 80 });
    expect(viewport.scrollLeft).toBe(0);
  });

  test('按住 Shift 滚：卡片内容上、标题栏、空白处，画布都横着走，内容不动（需求 0082）', async () => {
    const { runtime } = await renderWorkbench();
    const cardId = await placeCard(runtime, SMALL_CARD);
    await placeCard(runtime, { col: 40, row: 0, w: 6, h: 6 });
    const textArea = await fillNoteWithLines(cardId);
    textArea.scrollTop = 0;
    const viewport = canvasViewport();
    const onContent = fireWheel(textArea, { deltaY: 100, shiftKey: true });
    expect(onContent.defaultPrevented).toBe(true);
    expect(viewport.scrollLeft).toBe(100);
    expect(textArea.scrollTop).toBe(0);
    fireWheel(headerOf(cardId), { deltaY: 50, shiftKey: true });
    expect(viewport.scrollLeft).toBe(150);
    // Mac 上按着 Shift 的鼠标滚轮，系统已经换成了横着的
    fireWheel(scrollContent(), { deltaX: 30, shiftKey: true });
    expect(viewport.scrollLeft).toBe(180);
  });

  test('拖着卡时指针停在别的卡上滚：画布横着走，那张卡的内容不动（需求 0082）', async () => {
    const { runtime } = await renderWorkbench();
    const dragged = await placeCard(runtime, { col: 0, row: 0, w: 6, h: 6 });
    const other = await placeCard(runtime, { col: 8, row: 0, w: 8, h: 8 });
    await placeCard(runtime, { col: 40, row: 0, w: 6, h: 6 });
    const textArea = await fillNoteWithLines(other);
    textArea.scrollTop = 0;
    const from = centerOf(headerOf(dragged));
    const over = centerOf(textArea);
    pressAndDrag(headerOf(dragged), from, over);
    const wheel = fireWheel(textArea, { deltaY: 90 });
    expect(wheel.defaultPrevented).toBe(true);
    expect(canvasViewport().scrollLeft).toBe(90);
    expect(textArea.scrollTop).toBe(0);
    await userEvent.keyboard('{Escape}');
    releasePointer(over);
  });

  test('卡片内容里竖着滚只归内容：滚得动、滚到顶、滚到底，画布都不动', async () => {
    const { runtime } = await renderWorkbench();
    const cardId = await placeCard(runtime, SMALL_CARD);
    await placeCard(runtime, { col: 40, row: 0, w: 6, h: 6 });
    const textArea = await fillNoteWithLines(cardId);
    const viewport = canvasViewport();
    viewport.scrollLeft = CANVAS_SCROLLED_PX;
    textArea.scrollTop = 0;
    const contentScroll = fireWheel(textArea, { deltaY: 100 });
    expect(contentScroll.defaultPrevented).toBe(false);
    fireWheel(textArea, { deltaY: -60 });
    expect(viewport.scrollLeft).toBe(CANVAS_SCROLLED_PX);
    textArea.scrollTop = textArea.scrollHeight;
    fireWheel(textArea, { deltaY: 60 });
    expect(viewport.scrollLeft).toBe(CANVAS_SCROLLED_PX);
  });

  test('内容本来就滚不了的卡上竖着滚，画布也不动', async () => {
    const { runtime } = await renderWorkbench();
    registerTestCards(runtime);
    const cardId = await placeCard(runtime, SMALL_CARD, testCounter.cardType.id);
    await placeCard(runtime, { col: 40, row: 0, w: 6, h: 6 });
    const output = cardLocator(cardId).getByLabelText(COUNTER_LABEL).element();
    fireWheel(output, { deltaY: 120 });
    expect(canvasViewport().scrollLeft).toBe(0);
  });

  test('卡片内容里有能横着滚的：横着扫归它，滚到头了拦下，画布不动', async () => {
    const { runtime } = await renderWorkbench();
    const cardId = await placeCard(runtime, SMALL_CARD);
    await placeCard(runtime, { col: 40, row: 0, w: 6, h: 6 });
    const textArea = await fillNoteWithLongLine(cardId);
    textArea.scrollLeft = 0;
    const inside = fireWheel(textArea, { deltaX: 90, deltaY: 10 });
    expect(inside.defaultPrevented).toBe(false);
    textArea.scrollLeft = textArea.scrollWidth;
    const pastTheEnd = fireWheel(textArea, { deltaX: 90, deltaY: 10 });
    expect(pastTheEnd.defaultPrevented).toBe(true);
    expect(canvasViewport().scrollLeft).toBe(0);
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

  test('只画眼前这一屏左右的卡：远处的卡连框也不画，滚过去才画出来，滚走了又收掉（需求 0023）', async () => {
    const { runtime } = await renderWorkbench();
    const near = await placeCard(runtime, SMALL_CARD);
    const far = await placeCard(runtime, { col: 60, row: 0, w: 6, h: 6 });
    expect(isDrawn(near)).toBe(true);
    expect(isDrawn(far)).toBe(false);
    canvasViewport().scrollLeft = 40 * TEST_GRID.colPx;
    await expect.poll(() => isDrawn(far)).toBe(true);
    await expect.poll(() => isDrawn(near)).toBe(false);
  });
});

describe('状态栏', () => {
  test('状态栏只有右边：缩略图、这一屏第几列到第几列、一共几张卡；选中一张卡，左边照样空着，缩略图里它是亮的（需求 0024）', async () => {
    const { runtime } = await renderWorkbench();
    const first = await placeCard(runtime, SMALL_CARD);
    await placeCard(runtime, { col: 10, row: 0, w: 6, h: 6 });
    await expect.element(statusBar).toMatchTextContent(/^第 1–32 列2 张卡$/);

    await userEvent.click(cardLocator(first).getByRole('textbox'));
    const blocks = (): Element[] => [...minimap.element().querySelectorAll('i')];
    await expect
      .poll(() => blocks().map((block) => block.getAttribute('data-focused')))
      .toEqual(['true', 'false']);
    await expect.element(statusBar).toMatchTextContent(/^第 1–32 列2 张卡$/);
    expect(statusBar.element().firstElementChild).toBe(minimap.element());
    // 缩略图里每张卡的小块是它卡片类型的颜色（需求 0013）
    const [firstBlock] = blocks();
    const blockColor = firstBlock === undefined ? '' : getComputedStyle(firstBlock).backgroundColor;
    expect(blockColor).not.toBe('rgba(0, 0, 0, 0)');

    canvasViewport().scrollLeft = 2 * TEST_GRID.colPx;
    await expect.element(statusBar).toMatchTextContent(/第 3–34 列2 张卡$/);
  });

  test('缩略图常驻在状态栏里，不滚也看得见；点它把画布滚到点的地方，拖动跟着滚', async () => {
    const { runtime } = await renderWorkbench();
    await placeCard(runtime, SMALL_CARD);
    const viewport = canvasViewport();
    const track = minimap.element().getBoundingClientRect();
    expect({ width: track.width, height: track.height }).toEqual(MINIMAP_SIZE);
    await expect.element(minimap).toBeVisible();
    // 画布右边永远留出一屏，滚过去之后画布会变宽；期望值要按点下去那一刻的宽度算，不能点完再读
    const middle = viewport.scrollWidth / 2 - viewport.clientWidth / 2;
    await userEvent.click(minimap, { position: { x: track.width / 2, y: track.height / 2 } });
    expect(Math.abs(viewport.scrollLeft - middle)).toBeLessThanOrEqual(1);
    await expect
      .element(minimap)
      .toHaveAttribute('aria-valuenow', String(Math.round(viewport.scrollLeft)));
    const trackY = track.top + track.height / 2;
    pressAndDrag(
      minimap.element(),
      { x: track.left + 20, y: trackY },
      { x: track.left, y: trackY },
    );
    expect(viewport.scrollLeft).toBe(0);
  });

  test('状态栏窄了收掉列号，缩略图和卡数还在', async () => {
    await renderWorkbench();
    await expect.element(statusBar.getByText('第 1–32 列')).toBeVisible();
    await page.viewport(NARROW_WINDOW_PX, window.innerHeight);
    await expect.element(statusBar.getByText('第 1–32 列')).not.toBeVisible();
    await expect.element(minimap).toBeVisible();
    await expect.element(statusBar.getByText('0 张卡')).toBeVisible();
  });
});
