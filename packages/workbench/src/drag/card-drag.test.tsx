import '@openatelier/ui/theme.css';
import type { GridRect, ResizeEdge, WorkbenchRuntime } from '@openatelier/client-core';
import type { CardId } from '@openatelier/sdk';
import { describe, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import canvasStyles from '../canvas/canvas.module.css';
import {
  centerOf,
  firePointer,
  movePointer,
  pressAndDrag,
  releasePointer,
  type Point,
} from '../pointer-testing.ts';
import {
  activeCanvasOf,
  addIdleCanvas,
  canvasViewport,
  cardElement,
  cardLocator,
  cardStateOf,
  placeCard,
  renderWorkbench,
  TEST_GRID,
} from '../testing.tsx';

const LEFT_CARD: GridRect = { col: 0, row: 0, w: 6, h: 6 };
const RIGHT_CARD: GridRect = { col: 10, row: 0, w: 6, h: 6 };
const toast = page.getByRole('status');

interface TwoCards {
  readonly runtime: WorkbenchRuntime;
  readonly left: CardId;
  readonly right: CardId;
}

async function renderTwoCards(right: GridRect = RIGHT_CARD): Promise<TwoCards> {
  const { runtime } = await renderWorkbench();
  const leftId = await placeCard(runtime, LEFT_CARD);
  const rightId = await placeCard(runtime, right);
  return { runtime, left: leftId, right: rightId };
}

function headerOf(cardId: CardId): Element {
  const header = cardElement(cardId).querySelector('[data-card-header]');
  if (header === null) {
    throw new Error(`卡 ${cardId} 没有标题栏`);
  }
  return header;
}

function previewRect(): DOMRect | undefined {
  const preview = document.querySelector(`.${canvasStyles.preview}`);
  return preview?.getBoundingClientRect();
}

function isPreviewValid(): string | null | undefined {
  return document.querySelector(`.${canvasStyles.preview}`)?.getAttribute('data-valid');
}

function isLifted(cardId: CardId): string | null {
  return cardElement(cardId).getAttribute('data-lifted');
}

function handleOf(cardId: CardId, edge: ResizeEdge): Element {
  const handle = cardElement(cardId).querySelector(`[data-edge="${edge}"]`);
  if (handle === null) {
    throw new Error(`卡 ${cardId} 没有 ${edge} 把手`);
  }
  return handle;
}

/** 按住一张卡的标题栏往整格数挪，让卡的左上角正好落到第 `col` 列、第 `row` 行，不松手。 */
function dragCardToCell(
  runtime: WorkbenchRuntime,
  cardId: CardId,
  cell: { readonly col: number; readonly row: number },
): Point {
  const { rect } = cardStateOf(runtime, cardId);
  const header = headerOf(cardId);
  const from = centerOf(header);
  const to = {
    x: from.x + (cell.col - rect.col) * TEST_GRID.colPx,
    y: from.y + (cell.row - rect.row) * TEST_GRID.rowPx,
  };
  pressAndDrag(header, from, to);
  return to;
}

describe('拖标题栏移动卡片', () => {
  test('拖动中原卡变淡、落点画出预览框；松手后卡挪到落点', async () => {
    const { runtime, left } = await renderTwoCards();
    const dropPoint = dragCardToCell(runtime, left, { col: 20, row: 6 });
    await expect.poll(() => isLifted(left)).toBe('true');
    expect(isPreviewValid()).toBe('true');
    const preview = previewRect();
    expect(preview?.width).toBe(LEFT_CARD.w * TEST_GRID.colPx - 8);
    releasePointer(dropPoint);
    await expect
      .poll(() => cardStateOf(runtime, left).rect)
      .toEqual({
        col: 20,
        row: 6,
        w: 6,
        h: 6,
      });
    expect(isLifted(left)).toBe('false');
    expect(previewRect()).toBeUndefined();
  });

  test('移动不到 4 像素不算拖动：卡不动，也不发命令', async () => {
    const { runtime, left } = await renderTwoCards();
    const header = headerOf(left);
    const from = centerOf(header);
    firePointer('pointerdown', header, from);
    firePointer('pointermove', window, { x: from.x + 2, y: from.y + 1 });
    firePointer('pointerup', window, { x: from.x + 2, y: from.y + 1 });
    expect(isLifted(left)).toBe('false');
    expect(cardStateOf(runtime, left).rect).toEqual(LEFT_CARD);
  });

  test('落点被占时吸附到 2 格以内最近的空位，不压在邻居身上', async () => {
    const { runtime, left, right } = await renderTwoCards();
    const dropPoint = dragCardToCell(runtime, left, { col: 14, row: 2 });
    await expect.poll(isPreviewValid).toBe('true');
    releasePointer(dropPoint);
    await expect.poll(() => cardStateOf(runtime, left).rect).not.toEqual(LEFT_CARD);
    const moved = cardStateOf(runtime, left).rect;
    const rightRect = cardStateOf(runtime, right).rect;
    expect(rightRect).toEqual(RIGHT_CARD);
    const isClearOfNeighbor =
      moved.col + moved.w <= rightRect.col || moved.col >= rightRect.col + rightRect.w;
    expect(isClearOfNeighbor).toBe(true);
    expect(Math.abs(moved.col - 14) + Math.abs(moved.row - 2)).toBeLessThanOrEqual(2);
  });

  test('附近都没有空位时预览框标成放不下，松手后卡回原处并提示', async () => {
    const { runtime, left } = await renderTwoCards({ col: 6, row: 0, w: 26, h: 16 });
    const dropPoint = dragCardToCell(runtime, left, { col: 12, row: 6 });
    await expect.poll(isPreviewValid).toBe('false');
    releasePointer(dropPoint);
    await expect.element(toast).toHaveTextContent('这里放不下，卡片回到了原位');
    expect(cardStateOf(runtime, left).rect).toEqual(LEFT_CARD);
    expect(cardElement(left).style.transform).toBe('');
  });

  test('拖动中按 Esc 取消：卡回原处，不发命令', async () => {
    const { runtime, left } = await renderTwoCards();
    dragCardToCell(runtime, left, { col: 20, row: 6 });
    await expect.poll(() => isLifted(left)).toBe('true');
    await userEvent.keyboard('{Escape}');
    await expect.poll(() => isLifted(left)).toBe('false');
    expect(cardElement(left).style.transform).toBe('');
    expect(cardStateOf(runtime, left).rect).toEqual(LEFT_CARD);
  });

  test('拖到别的卡的标题栏上：提示「松手并成页签」，松手后两张卡的页签并成一张', async () => {
    const { runtime, left, right } = await renderTwoCards();
    const header = headerOf(left);
    const target = centerOf(headerOf(right));
    pressAndDrag(header, centerOf(header), target);
    await expect.poll(() => headerOf(right).getAttribute('data-merge-target')).toBe('true');
    await expect.element(cardLocator(right).getByText('松手并成页签')).toBeVisible();
    expect(previewRect()).toBeUndefined();
    releasePointer(target);
    await expect.poll(() => activeCanvasOf(runtime).getState().cards).toHaveLength(1);
    const merged = cardStateOf(runtime, right);
    expect(merged.tabs).toHaveLength(2);
    await expect.poll(() => cardLocator(right).getByRole('tab').elements()).toHaveLength(2);
  });

  test('把卡拖到图标栏上松手：卡留在这张画布上，别的画布不受影响，也不会切画布', async () => {
    const { runtime, left } = await renderTwoCards();
    const idleCanvasId = await addIdleCanvas(runtime, { name: '设计', icon: 'palette' });
    const header = headerOf(left);
    const target = centerOf(page.getByRole('button', { name: '设计' }).element());
    pressAndDrag(header, centerOf(header), target);
    releasePointer(target);
    await expect.poll(() => isLifted(left)).toBe('false');
    expect(runtime.canvasList.getState().activeCanvasId).not.toBe(idleCanvasId);
    expect(runtime.canvas(idleCanvasId)?.getState().cards ?? []).toHaveLength(0);
    expect(activeCanvasOf(runtime).getState().cards).toHaveLength(2);
    expect(cardStateOf(runtime, left).rect).toMatchObject({ w: 6, h: 6 });
  });

  test('拖到画布右边缘停住：画布自动往右滚', async () => {
    const { runtime, left } = await renderTwoCards();
    await placeCard(runtime, { col: 40, row: 0, w: 6, h: 6 });
    const header = headerOf(left);
    const viewportBox = canvasViewport().getBoundingClientRect();
    pressAndDrag(header, centerOf(header), {
      x: viewportBox.right - 4,
      y: viewportBox.top + 100,
    });
    await expect.poll(() => canvasViewport().scrollLeft, { timeout: 2000 }).toBeGreaterThan(0);
    await userEvent.keyboard('{Escape}');
  });
});

describe('缩放卡片', () => {
  test('拖右边：只有右边跟着走，松手后发命令', async () => {
    const { runtime, left } = await renderTwoCards();
    const handle = handleOf(left, 'e');
    const from = centerOf(handle);
    const to = { x: from.x + 3 * TEST_GRID.colPx, y: from.y };
    pressAndDrag(handle, from, to);
    expect(cardElement(left).getAttribute('data-resizing')).toBe('true');
    releasePointer(to);
    await expect
      .poll(() => cardStateOf(runtime, left).rect)
      .toEqual({
        col: 0,
        row: 0,
        w: 9,
        h: 6,
      });
    expect(cardElement(left).getAttribute('data-resizing')).toBe('false');
  });

  test('拖到邻居上就停住，不动邻居', async () => {
    const { runtime, left, right } = await renderTwoCards();
    const handle = handleOf(left, 'e');
    const from = centerOf(handle);
    const to = { x: from.x + 20 * TEST_GRID.colPx, y: from.y };
    pressAndDrag(handle, from, to);
    releasePointer(to);
    await expect.poll(() => cardStateOf(runtime, left).rect.w).toBe(10);
    expect(cardStateOf(runtime, right).rect).toEqual(RIGHT_CARD);
  });

  test('拖上边：往上拖到画布顶就停；最小不小于 4 列 × 3 行', async () => {
    const { runtime, left } = await renderTwoCards();
    await activeCanvasOf(runtime).dispatch('moveCard', {
      cardId: left,
      rect: { col: 0, row: 4, w: 6, h: 6 },
    });
    const north = handleOf(left, 'n');
    const upFrom = centerOf(north);
    const upTo = { x: upFrom.x, y: upFrom.y - 10 * TEST_GRID.rowPx };
    pressAndDrag(north, upFrom, upTo);
    releasePointer(upTo);
    await expect
      .poll(() => cardStateOf(runtime, left).rect)
      .toEqual({
        col: 0,
        row: 0,
        w: 6,
        h: 10,
      });
    const south = handleOf(left, 's');
    const shrinkFrom = centerOf(south);
    const shrinkTo = { x: shrinkFrom.x, y: shrinkFrom.y - 20 * TEST_GRID.rowPx };
    pressAndDrag(south, shrinkFrom, shrinkTo);
    releasePointer(shrinkTo);
    await expect.poll(() => cardStateOf(runtime, left).rect.h).toBe(3);
  });

  test('拖了一圈又回到原来大小：不发命令', async () => {
    const { runtime, left } = await renderTwoCards();
    const dispatch = vi.spyOn(activeCanvasOf(runtime), 'dispatch');
    const handle = handleOf(left, 'se');
    const from = centerOf(handle);
    pressAndDrag(handle, from, { x: from.x + 2 * TEST_GRID.colPx, y: from.y });
    movePointer(from);
    releasePointer(from);
    expect(dispatch).not.toHaveBeenCalled();
    expect(cardStateOf(runtime, left).rect).toEqual(LEFT_CARD);
  });

  test('缩放中按 Esc：卡回到原来的大小', async () => {
    const { runtime, left } = await renderTwoCards();
    const handle = handleOf(left, 'se');
    const from = centerOf(handle);
    pressAndDrag(handle, from, {
      x: from.x + 3 * TEST_GRID.colPx,
      y: from.y + 2 * TEST_GRID.rowPx,
    });
    await userEvent.keyboard('{Escape}');
    expect(cardStateOf(runtime, left).rect).toEqual(LEFT_CARD);
    expect(cardElement(left).getAttribute('data-resizing')).toBe('false');
    const box = cardElement(left).getBoundingClientRect();
    expect(box.width).toBe(LEFT_CARD.w * TEST_GRID.colPx - 8);
  });

  test('缩放的命令被拒时，卡回到原来的大小并提示原因', async () => {
    const { runtime, left } = await renderTwoCards();
    vi.spyOn(activeCanvasOf(runtime), 'dispatch').mockRejectedValueOnce(new Error('那里放不下'));
    const handle = handleOf(left, 'e');
    const from = centerOf(handle);
    const to = { x: from.x + 3 * TEST_GRID.colPx, y: from.y };
    pressAndDrag(handle, from, to);
    releasePointer(to);
    await expect.element(toast).toHaveTextContent('操作没成功：那里放不下');
    expect(cardStateOf(runtime, left).rect).toEqual(LEFT_CARD);
    expect(cardElement(left).getBoundingClientRect().width).toBe(LEFT_CARD.w * TEST_GRID.colPx - 8);
  });

  test('双击边：往空白处一直伸到碰到邻居', async () => {
    const { runtime, left, right } = await renderTwoCards();
    await userEvent.dblClick(handleOf(left, 'e'));
    await expect.poll(() => cardStateOf(runtime, left).rect.w).toBe(10);
    expect(cardStateOf(runtime, right).rect).toEqual(RIGHT_CARD);
  });

  test('固定的卡缩放时不超出固定区', async () => {
    const { runtime, left } = await renderTwoCards();
    await activeCanvasOf(runtime).dispatch('pinCard', { cardId: left, isPinned: true, viewCol: 0 });
    await expect.poll(() => cardStateOf(runtime, left).isPinned).toBe(true);
    await userEvent.dblClick(handleOf(left, 'e'));
    await expect.poll(() => cardStateOf(runtime, left).rect.w).toBe(24);
  });
});
