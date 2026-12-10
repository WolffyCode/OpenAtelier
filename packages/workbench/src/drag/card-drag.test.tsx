import '@openatelier/ui/theme.css';
import { cardPixelSize, type ResizeEdge } from '@openatelier/client-core';
import { MIN_CARD_SIZE, type CardId } from '@openatelier/sdk';
import { describe, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import {
  centerOf,
  movePointer,
  pressAndDrag,
  releasePointer,
  type Point,
} from '../pointer-testing.ts';
import {
  activeCanvasOf,
  addIdleCanvas,
  cardElement,
  cardRectOf,
  cardStateOf,
  TEST_GRID,
} from '../testing.tsx';
import { appRegionOf, stubDesktopWindow } from '../window-chrome/window-chrome-testing.ts';
import { headerOf, LEFT_CARD, renderTwoCards, RIGHT_CARD } from './drag-testing.ts';

const MINIMUM = cardPixelSize(MIN_CARD_SIZE, { w: TEST_GRID.colPx, h: TEST_GRID.rowPx });
const toast = page.getByRole('status');

function handleOf(cardId: CardId, edge: ResizeEdge): Element {
  const handle = cardElement(cardId).querySelector(`[data-edge="${edge}"]`);
  if (handle === null) {
    throw new Error(`卡 ${cardId} 没有 ${edge} 把手`);
  }
  return handle;
}

/** 按住标题栏左边一点（不在按钮、页签上），拖过 `by`。 */
function dragHeaderBy(cardId: CardId, by: Point): { from: Point; to: Point } {
  const box = headerOf(cardId).getBoundingClientRect();
  const from = { x: box.left + 8, y: box.top + box.height / 2 };
  const to = { x: from.x + by.x, y: from.y + by.y };
  pressAndDrag(headerOf(cardId), from, to);
  return { from, to };
}

function isLifted(cardId: CardId): string | null {
  return cardElement(cardId).getAttribute('data-lifted');
}

const chipRegion = (): string => appRegionOf('[data-window-chip]');

describe('拖标题栏挪卡（需求 0186）', () => {
  test('卡贴着指针走：按下时指针在卡上哪一点，拖着走它还在那一点；拖动中只改 transform，网格点亮起', async () => {
    const { runtime, left } = await renderTwoCards();
    const before = cardElement(left).getBoundingClientRect();
    const { from, to } = dragHeaderBy(left, { x: 237, y: 151 });
    const after = cardElement(left).getBoundingClientRect();
    expect(to.x - after.left).toBeCloseTo(from.x - before.left, 1);
    expect(to.y - after.top).toBeCloseTo(from.y - before.top, 1);
    await expect.poll(() => isLifted(left)).toBe('true');
    expect(document.querySelector('[data-grid-dots]')?.getAttribute('data-visible')).toBe('true');
    // 拖动中不写模型
    expect(cardRectOf(runtime, left)).toEqual(LEFT_CARD);
    releasePointer(to);
    await expect
      .poll(() => cardRectOf(runtime, left))
      .toEqual({ ...LEFT_CARD, x: LEFT_CARD.x + 237, y: LEFT_CARD.y + 151 });
    await expect.poll(() => isLifted(left)).toBe('false');
  });

  test('叠到别的卡的卡身上松手：盖在它上面，只动自己这张', async () => {
    const { runtime, left, right } = await renderTwoCards();
    const { to } = dragHeaderBy(left, { x: 300, y: 60 });
    releasePointer(to);
    await expect.poll(() => cardRectOf(runtime, left).x).toBe(LEFT_CARD.x + 300);
    expect(cardRectOf(runtime, right)).toEqual(RIGHT_CARD);
    expect(cardStateOf(runtime, left).z).toBeGreaterThan(cardStateOf(runtime, right).z);
  });

  test('移动不到 4 像素不算拖动：卡不动，也不发命令', async () => {
    const { runtime, left } = await renderTwoCards();
    const dispatch = vi.spyOn(activeCanvasOf(runtime), 'dispatch');
    const box = headerOf(left).getBoundingClientRect();
    const from = { x: box.left + 8, y: box.top + 5 };
    pressAndDrag(headerOf(left), from, from);
    releasePointer({ x: from.x + 2, y: from.y });
    expect(dispatch.mock.calls.filter(([name]) => name === 'moveCard')).toHaveLength(0);
  });

  test('拖动中按 Esc：卡滑回原处（只动 transform），不发命令', async () => {
    // 测的就是滑回去的动画：不按「减少动态效果」来
    const { runtime, left } = await renderTwoCards({ motion: 'full' });
    const dispatch = vi.spyOn(activeCanvasOf(runtime), 'dispatch');
    dragHeaderBy(left, { x: 200, y: 200 });
    await userEvent.keyboard('{Escape}');
    expect(cardElement(left).getAttribute('data-returning')).toBe('true');
    expect(cardElement(left).style.transform).toBe(
      `translate(${String(LEFT_CARD.x)}px, ${String(LEFT_CARD.y)}px)`,
    );
    expect(dispatch.mock.calls.filter(([name]) => name === 'moveCard')).toHaveLength(0);
  });

  test('减少动态效果时拖动中按 Esc：卡直接放回原处，不标「在滑回去」（主题把过渡时长定成 0，等不到 transitionend）', async () => {
    const { left } = await renderTwoCards();
    dragHeaderBy(left, { x: 200, y: 200 });
    await userEvent.keyboard('{Escape}');
    expect(cardElement(left).dataset.returning).toBeUndefined();
    expect(cardElement(left).style.transform).toBe(
      `translate(${String(LEFT_CARD.x)}px, ${String(LEFT_CARD.y)}px)`,
    );
  });

  test('移动的命令被拒时，卡回到原处并提示原因', async () => {
    const { runtime, left } = await renderTwoCards();
    const canvas = activeCanvasOf(runtime);
    const dispatch = canvas.dispatch.bind(canvas);
    vi.spyOn(canvas, 'dispatch').mockImplementation((name, input) =>
      name === 'moveCard' ? Promise.reject(new Error('只读')) : dispatch(name, input),
    );
    const { to } = dragHeaderBy(left, { x: 120, y: 90 });
    releasePointer(to);
    await expect.element(toast).toHaveTextContent('操作没成功：只读');
    expect(cardRectOf(runtime, left)).toEqual(LEFT_CARD);
    expect(cardElement(left).style.transform).toBe(
      `translate(${String(LEFT_CARD.x)}px, ${String(LEFT_CARD.y)}px)`,
    );
  });

  test('拖了一圈又回到原处：不发命令', async () => {
    const { runtime, left } = await renderTwoCards();
    const dispatch = vi.spyOn(activeCanvasOf(runtime), 'dispatch');
    const { from } = dragHeaderBy(left, { x: 150, y: 80 });
    movePointer(from);
    releasePointer(from);
    expect(dispatch.mock.calls.filter(([name]) => name === 'moveCard')).toHaveLength(0);
    expect(cardRectOf(runtime, left)).toEqual(LEFT_CARD);
  });

  test('拖动中拖着的卡浮在别的卡上面：盖到右边那张上时露出来的是它', async () => {
    const { runtime, left, right } = await renderTwoCards();
    const box = headerOf(left).getBoundingClientRect();
    const from = { x: box.left + 8, y: box.top + box.height / 2 };
    const over = centerOf(cardElement(right));
    pressAndDrag(headerOf(left), from, over);
    await expect.poll(() => isLifted(left)).toBe('true');
    const leftZ = Number(getComputedStyle(cardElement(left)).zIndex);
    const rightZ = Number(getComputedStyle(cardElement(right)).zIndex);
    expect(leftZ).toBeGreaterThan(rightZ);
    expect(cardStateOf(runtime, left).z).toBeGreaterThan(cardStateOf(runtime, right).z);
    releasePointer(over);
  });

  test('拖动中滚轮平移画布：拖着的卡照样跟着指针', async () => {
    const { runtime, left } = await renderTwoCards();
    const { to } = dragHeaderBy(left, { x: 100, y: 50 });
    const before = cardElement(left).getBoundingClientRect();
    document
      .querySelector('[data-canvas-area]')
      ?.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaX: 80 }));
    const after = cardElement(left).getBoundingClientRect();
    expect(after.left).toBeCloseTo(before.left, 0);
    releasePointer(to);
    await expect.poll(() => cardRectOf(runtime, left).x).toBeCloseTo(LEFT_CARD.x + 100 + 80, 0);
  });

  test('把卡拖到浮岛的画布按钮上松手：卡留在这张画布上，别的画布不受影响，也不会切画布（需求 0196）', async () => {
    const { runtime, left } = await renderTwoCards();
    const idleCanvasId = await addIdleCanvas(runtime, { name: '设计', icon: 'palette' });
    const header = headerOf(left);
    const target = centerOf(page.getByRole('button', { name: '画布列表' }).element());
    pressAndDrag(header, centerOf(header), target);
    releasePointer(target);
    await expect.poll(() => isLifted(left)).toBe('false');
    expect(runtime.canvasList.getState().activeCanvasId).not.toBe(idleCanvasId);
    expect(runtime.canvas(idleCanvasId)?.getState().cards ?? []).toHaveLength(0);
    expect(activeCanvasOf(runtime).getState().cards).toHaveLength(2);
  });

  test('拖动中红绿灯那块不当窗口拖动区，松手后恢复：Mac 客户端里指针进了那块拖动也不会断（需求 0197）', async () => {
    stubDesktopWindow();
    const { left } = await renderTwoCards();
    await expect.poll(chipRegion).toBe('drag');
    const { to } = dragHeaderBy(left, { x: 40, y: 0 });
    await expect.poll(chipRegion).toBe('no-drag');
    releasePointer(to);
    await expect.poll(chipRegion).toBe('drag');
  });
});

describe('拖边、角改大小（需求 0186）', () => {
  test('拖右边：右边跟着指针走，松手才发命令，别的卡不动、可以盖上去', async () => {
    const { runtime, left, right } = await renderTwoCards();
    const handle = handleOf(left, 'e');
    const from = centerOf(handle);
    const to = { x: from.x + 173, y: from.y };
    pressAndDrag(handle, from, to);
    expect(cardElement(left).getBoundingClientRect().width).toBe(LEFT_CARD.w + 173);
    expect(cardRectOf(runtime, left)).toEqual(LEFT_CARD);
    releasePointer(to);
    await expect.poll(() => cardRectOf(runtime, left).w).toBe(LEFT_CARD.w + 173);
    expect(cardRectOf(runtime, right)).toEqual(RIGHT_CARD);
  });

  test('拖左上角：按原来的长宽比整体缩放，右下角不动', async () => {
    const { runtime, left } = await renderTwoCards();
    const handle = handleOf(left, 'nw');
    const from = centerOf(handle);
    const to = { x: from.x - 60, y: from.y - 60 };
    pressAndDrag(handle, from, to);
    releasePointer(to);
    await expect.poll(() => cardRectOf(runtime, left).w).toBeGreaterThan(LEFT_CARD.w);
    const rect = cardRectOf(runtime, left);
    expect(rect.w / rect.h).toBeCloseTo(LEFT_CARD.w / LEFT_CARD.h, 2);
    expect(rect.x + rect.w).toBeCloseTo(LEFT_CARD.x + LEFT_CARD.w, 1);
    expect(rect.y + rect.h).toBeCloseTo(LEFT_CARD.y + LEFT_CARD.h, 1);
  });

  test('最小不小于 4 列 × 3 行（按一格多大换成像素）', async () => {
    const { runtime, left } = await renderTwoCards();
    const handle = handleOf(left, 'se');
    const from = centerOf(handle);
    pressAndDrag(handle, from, { x: from.x - 1000, y: from.y });
    const handleS = handleOf(left, 's');
    releasePointer({ x: from.x - 1000, y: from.y });
    await expect.poll(() => cardRectOf(runtime, left).w).toBeLessThan(LEFT_CARD.w);
    const fromS = centerOf(handleS);
    pressAndDrag(handleS, fromS, { x: fromS.x, y: fromS.y - 1000 });
    releasePointer({ x: fromS.x, y: fromS.y - 1000 });
    await expect.poll(() => cardRectOf(runtime, left).h).toBeCloseTo(MINIMUM.h, 1);
    expect(cardRectOf(runtime, left).w).toBeGreaterThanOrEqual(MINIMUM.w - 0.01);
  });

  test('改大小中滚轮平移画布：被拖的边照样跟着指针', async () => {
    const { runtime, left } = await renderTwoCards();
    const handle = handleOf(left, 'e');
    const from = centerOf(handle);
    const to = { x: from.x + 100, y: from.y };
    pressAndDrag(handle, from, to);
    const rightEdge = (): number => cardElement(left).getBoundingClientRect().right;
    const before = rightEdge();
    document
      .querySelector('[data-canvas-area]')
      ?.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaX: 60 }));
    expect(rightEdge()).toBeCloseTo(before, 0);
    releasePointer(to);
    await expect.poll(() => cardRectOf(runtime, left).w).toBeCloseTo(LEFT_CARD.w + 100 + 60, 0);
  });

  test('改大小中按 Esc：卡回到原来的大小，不发命令', async () => {
    const { runtime, left } = await renderTwoCards();
    const dispatch = vi.spyOn(activeCanvasOf(runtime), 'dispatch');
    const handle = handleOf(left, 's');
    const from = centerOf(handle);
    pressAndDrag(handle, from, { x: from.x, y: from.y + 80 });
    movePointer({ x: from.x, y: from.y + 90 });
    await userEvent.keyboard('{Escape}');
    expect(cardElement(left).style.height).toBe(`${String(LEFT_CARD.h)}px`);
    expect(dispatch.mock.calls.filter(([name]) => name === 'moveCard')).toHaveLength(0);
  });

  test('改大小的命令被拒时，卡回到原来的大小并提示原因', async () => {
    const { runtime, left } = await renderTwoCards();
    const canvas = activeCanvasOf(runtime);
    const dispatch = canvas.dispatch.bind(canvas);
    vi.spyOn(canvas, 'dispatch').mockImplementation((name, input) =>
      name === 'moveCard' ? Promise.reject(new Error('只读')) : dispatch(name, input),
    );
    const handle = handleOf(left, 'e');
    const from = centerOf(handle);
    pressAndDrag(handle, from, { x: from.x + 120, y: from.y });
    releasePointer({ x: from.x + 120, y: from.y });
    await expect.element(toast).toHaveTextContent('操作没成功：只读');
    expect(cardRectOf(runtime, left)).toEqual(LEFT_CARD);
    await expect.poll(() => cardElement(left).style.width).toBe(`${String(LEFT_CARD.w)}px`);
  });

  test('拖了一圈又回到原来大小：不发命令', async () => {
    const { runtime, left } = await renderTwoCards();
    const dispatch = vi.spyOn(activeCanvasOf(runtime), 'dispatch');
    const handle = handleOf(left, 'e');
    const from = centerOf(handle);
    pressAndDrag(handle, from, { x: from.x + 100, y: from.y });
    movePointer(from);
    releasePointer(from);
    expect(dispatch.mock.calls.filter(([name]) => name === 'moveCard')).toHaveLength(0);
  });
});
