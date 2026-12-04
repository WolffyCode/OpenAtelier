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
  cardBoxOf,
  cardElement,
  cardLocator,
  cardRectOf,
  cardStateOf,
  placeCard,
  renderWorkbench,
  setCardStatus,
  TEST_GRID,
} from '../testing.tsx';

const LEFT_CARD: GridRect = { col: 0, row: 0, w: 6, h: 6 };
const RIGHT_CARD: GridRect = { col: 10, row: 0, w: 6, h: 6 };
const CARD_GAP = 8;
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

function isLifted(cardId: CardId): string | null {
  return cardElement(cardId).getAttribute('data-lifted');
}

function areGridDotsShown(): string | null | undefined {
  return document.querySelector(`.${canvasStyles.gridDots}`)?.getAttribute('data-visible');
}

function handleOf(cardId: CardId, edge: ResizeEdge): Element {
  const handle = cardElement(cardId).querySelector(`[data-edge="${edge}"]`);
  if (handle === null) {
    throw new Error(`卡 ${cardId} 没有 ${edge} 把手`);
  }
  return handle;
}

/** 滚动画布上第 `col` 列那张卡在屏幕上的左边缘。 */
function screenLeftOfColumn(col: number): number {
  const viewport = canvasViewport();
  const box = viewport.getBoundingClientRect();
  return box.left + CARD_GAP + col * TEST_GRID.colPx - viewport.scrollLeft;
}

/** 按住一张卡的标题栏往整格数挪，让卡的左上角正好落到第 `col` 列、第 `row` 行，不松手。 */
function dragCardToCell(
  runtime: WorkbenchRuntime,
  cardId: CardId,
  cell: { readonly col: number; readonly row: number },
): Point {
  const card = cardStateOf(runtime, cardId);
  if (card.status === 'floating') {
    throw new Error('悬浮的卡不按格子算');
  }
  const header = headerOf(cardId);
  const from = centerOf(header);
  const to = {
    x: from.x + (cell.col - card.rect.col) * TEST_GRID.colPx,
    y: from.y + (cell.row - card.rect.row) * TEST_GRID.rowPx,
  };
  pressAndDrag(header, from, to);
  return to;
}

describe('拖标题栏移动卡片', () => {
  test('拖动中原卡变淡、落点画出预览框、网格点浮现；松手后卡挪到落点', async () => {
    const { runtime, left } = await renderTwoCards();
    expect(areGridDotsShown()).toBe('false');
    const dropPoint = dragCardToCell(runtime, left, { col: 20, row: 6 });
    await expect.poll(() => isLifted(left)).toBe('true');
    expect(areGridDotsShown()).toBe('true');
    const preview = previewRect();
    expect(preview?.width).toBe(LEFT_CARD.w * TEST_GRID.colPx - CARD_GAP);
    expect(preview?.left).toBe(screenLeftOfColumn(20));
    releasePointer(dropPoint);
    await expect.poll(() => cardRectOf(runtime, left)).toEqual({ col: 20, row: 6, w: 6, h: 6 });
    expect(isLifted(left)).toBe('false');
    expect(previewRect()).toBeUndefined();
    expect(areGridDotsShown()).toBe('false');
    expect(cardElement(left).style.transform).toBe('');
  });

  test('移动不到 4 像素不算拖动：卡不动，也不发命令', async () => {
    const { runtime, left } = await renderTwoCards();
    const header = headerOf(left);
    const from = centerOf(header);
    firePointer('pointerdown', header, from);
    firePointer('pointermove', window, { x: from.x + 2, y: from.y + 1 });
    firePointer('pointerup', window, { x: from.x + 2, y: from.y + 1 });
    expect(isLifted(left)).toBe('false');
    expect(cardRectOf(runtime, left)).toEqual(LEFT_CARD);
  });

  test('拖了一圈又回到原处松手：不发命令', async () => {
    const { runtime, left } = await renderTwoCards();
    const dispatch = vi.spyOn(activeCanvasOf(runtime), 'dispatch');
    const header = headerOf(left);
    const from = centerOf(header);
    pressAndDrag(header, from, { x: from.x + 3 * TEST_GRID.colPx, y: from.y });
    movePointer(from);
    releasePointer(from);
    expect(dispatch).not.toHaveBeenCalled();
    expect(cardRectOf(runtime, left)).toEqual(LEFT_CARD);
    await expect.poll(() => isLifted(left)).toBe('false');
  });

  test('移动的命令被拒时，卡回到原处并提示原因', async () => {
    const { runtime, left } = await renderTwoCards();
    vi.spyOn(activeCanvasOf(runtime), 'dispatch').mockRejectedValueOnce(new Error('那里放不下'));
    const dropPoint = dragCardToCell(runtime, left, { col: 20, row: 6 });
    releasePointer(dropPoint);
    await expect.element(toast).toHaveTextContent('操作没成功：那里放不下');
    expect(cardRectOf(runtime, left)).toEqual(LEFT_CARD);
    expect(cardElement(left).style.transform).toBe('');
    await expect
      .poll(() => Math.round(cardElement(left).getBoundingClientRect().left))
      .toBe(Math.round(screenLeftOfColumn(LEFT_CARD.col)));
  });

  test('画布上只有一张卡时照样能拖动', async () => {
    const { runtime } = await renderWorkbench();
    const only = await placeCard(runtime, LEFT_CARD);
    expect(cardElement(only).getAttribute('data-movable')).toBe('true');
    const dropPoint = dragCardToCell(runtime, only, { col: 12, row: 2 });
    releasePointer(dropPoint);
    await expect.poll(() => cardRectOf(runtime, only)).toEqual({ col: 12, row: 2, w: 6, h: 6 });
  });
});

describe('挤占', () => {
  test('压住别的卡时它向右让开：拖动中就动着让开，松手后两张卡的新位置是一条命令', async () => {
    const { runtime, left, right } = await renderTwoCards();
    const dispatch = vi.spyOn(activeCanvasOf(runtime), 'dispatch');
    const dropPoint = dragCardToCell(runtime, left, { col: 10, row: 3 });
    // 被挤开的卡先在界面上让开，模型里还没变
    await expect
      .poll(() => cardElement(right).getBoundingClientRect().left)
      .toBe(screenLeftOfColumn(16));
    expect(cardRectOf(runtime, right)).toEqual(RIGHT_CARD);
    expect(getComputedStyle(cardElement(right)).transitionProperty).toContain('left');
    expect(getComputedStyle(cardElement(left)).transitionProperty).toBe('none');
    releasePointer(dropPoint);
    await expect.poll(() => cardRectOf(runtime, right).col).toBe(16);
    expect(cardRectOf(runtime, left)).toEqual({ col: 10, row: 3, w: 6, h: 6 });
    const moveCommands = dispatch.mock.calls.filter(([command]) => command === 'moveCard');
    expect(moveCommands).toHaveLength(1);
  });

  test('连锁让开：被挤开的卡又压住更右边的卡，就一直让下去', async () => {
    const { runtime, left, right } = await renderTwoCards();
    const third = await placeCard(runtime, { col: 17, row: 0, w: 6, h: 6 });
    const dropPoint = dragCardToCell(runtime, left, { col: 10, row: 3 });
    await expect
      .poll(() => cardElement(third).getBoundingClientRect().left)
      .toBe(screenLeftOfColumn(22));
    releasePointer(dropPoint);
    await expect.poll(() => cardRectOf(runtime, right).col).toBe(16);
    expect(cardRectOf(runtime, third).col).toBe(22);
  });

  test('拖动中按 Esc 取消：被挤开的卡全部回原位，不发命令', async () => {
    const { runtime, left, right } = await renderTwoCards();
    const rightLeftBefore = cardElement(right).getBoundingClientRect().left;
    dragCardToCell(runtime, left, { col: 10, row: 3 });
    await expect
      .poll(() => cardElement(right).getBoundingClientRect().left)
      .toBe(screenLeftOfColumn(16));
    await userEvent.keyboard('{Escape}');
    await expect.poll(() => isLifted(left)).toBe('false');
    expect(cardElement(left).style.transform).toBe('');
    expect(cardRectOf(runtime, left)).toEqual(LEFT_CARD);
    await expect.poll(() => cardElement(right).getBoundingClientRect().left).toBe(rightLeftBefore);
    expect(cardRectOf(runtime, right)).toEqual(RIGHT_CARD);
  });

  test('固定的卡不参与挤占：普通卡压上去也不会把它挤开', async () => {
    const { runtime, left, right } = await renderTwoCards();
    await setCardStatus(runtime, right, { status: 'pinned' });
    const pinnedLeft = cardElement(right).getBoundingClientRect().left;
    const dropPoint = dragCardToCell(runtime, left, { col: 10, row: 3 });
    expect(cardElement(right).getBoundingClientRect().left).toBe(pinnedLeft);
    releasePointer(dropPoint);
    await expect.poll(() => cardRectOf(runtime, left).col).toBe(10);
    expect(cardStateOf(runtime, right)).toMatchObject({ status: 'pinned', rect: RIGHT_CARD });
  });
});

describe('挤占和合并怎么分', () => {
  test('指针落在目标卡的标题栏上：提示「松手并成页签」，不挤占；松手后并成一张', async () => {
    const { runtime, left, right } = await renderTwoCards();
    const header = headerOf(left);
    const target = centerOf(headerOf(right));
    pressAndDrag(header, centerOf(header), target);
    await expect.poll(() => headerOf(right).getAttribute('data-merge-target')).toBe('true');
    await expect.element(cardLocator(right).getByText('松手并成页签')).toBeVisible();
    expect(previewRect()).toBeUndefined();
    expect(cardElement(right).getBoundingClientRect().left).toBe(screenLeftOfColumn(10));
    releasePointer(target);
    await expect.poll(() => activeCanvasOf(runtime).getState().cards).toHaveLength(1);
    const merged = cardStateOf(runtime, right);
    expect(merged.tabs).toHaveLength(2);
    await expect.poll(() => cardLocator(right).getByRole('tab').elements()).toHaveLength(2);
  });

  test('指针落在两张卡的缝隙里：挤占，不合并', async () => {
    const { runtime, left, right } = await renderTwoCards();
    // 第 6～10 列是两张卡之间的缝隙，指针落在那里
    const dropPoint = dragCardToCell(runtime, left, { col: 7, row: 0 });
    await expect.poll(() => previewRect()?.left).toBe(screenLeftOfColumn(7));
    expect(headerOf(right).getAttribute('data-merge-target')).toBe('false');
    releasePointer(dropPoint);
    await expect.poll(() => cardRectOf(runtime, left).col).toBe(7);
    expect(activeCanvasOf(runtime).getState().cards).toHaveLength(2);
    expect(cardRectOf(runtime, right).col).toBe(13);
  });
});

describe('固定的卡和悬浮的卡也能拖', () => {
  test('固定的卡按屏幕坐标拖：拖完它还是钉在屏幕上不随滚动动', async () => {
    const { runtime, left, right } = await renderTwoCards();
    await setCardStatus(runtime, left, { status: 'pinned' });
    await expect.poll(() => cardStateOf(runtime, left).status).toBe('pinned');
    const dropPoint = dragCardToCell(runtime, left, { col: 2, row: 4 });
    releasePointer(dropPoint);
    await expect
      .poll(() => cardStateOf(runtime, left))
      .toMatchObject({ status: 'pinned', rect: { col: 2, row: 4, w: 6, h: 6 } });
    const pinnedLeft = cardElement(left).getBoundingClientRect().left;
    canvasViewport().scrollLeft = 4 * TEST_GRID.colPx;
    await expect
      .poll(() => cardElement(right).getBoundingClientRect().left)
      .toBe(screenLeftOfColumn(10));
    expect(cardElement(left).getBoundingClientRect().left).toBe(pinnedLeft);
  });

  test('悬浮的卡按像素拖，不吸附格子', async () => {
    const { runtime, left } = await renderTwoCards();
    await setCardStatus(runtime, left, {
      status: 'floating',
      box: { left: 0.1, top: 0.1, width: 0.2, height: 0.3 },
    });
    await expect.poll(() => cardStateOf(runtime, left).status).toBe('floating');
    const before = cardElement(left).getBoundingClientRect();
    const header = headerOf(left);
    const from = centerOf(header);
    const to = { x: from.x + 37, y: from.y + 23 };
    pressAndDrag(header, from, to);
    await expect.poll(() => isLifted(left)).toBe('true');
    expect(Math.round(cardElement(left).getBoundingClientRect().left - before.left)).toBe(37);
    releasePointer(to);
    await expect.poll(() => isLifted(left)).toBe('false');
    const moved = cardStateOf(runtime, left);
    if (moved.status !== 'floating') {
      throw new Error('这张卡该还是悬浮的');
    }
    const areaWidth = canvasViewport().getBoundingClientRect().width;
    expect(Math.round(moved.box.left * areaWidth)).toBe(Math.round(0.1 * areaWidth) + 37);
    expect(Math.round(cardElement(left).getBoundingClientRect().left - before.left)).toBe(37);
  });

  test('悬浮的卡拖动中按 Esc：回到原来的位置，不发命令', async () => {
    const { runtime, left } = await renderTwoCards();
    const box = { left: 0.1, top: 0.1, width: 0.2, height: 0.3 };
    await setCardStatus(runtime, left, { status: 'floating', box });
    await expect.poll(() => cardStateOf(runtime, left).status).toBe('floating');
    const before = cardElement(left).getBoundingClientRect();
    const header = headerOf(left);
    const from = centerOf(header);
    pressAndDrag(header, from, { x: from.x + 60, y: from.y + 40 });
    await expect.poll(() => isLifted(left)).toBe('true');
    await userEvent.keyboard('{Escape}');
    await expect.poll(() => isLifted(left)).toBe('false');
    expect(cardBoxOf(runtime, left)).toEqual(box);
    await expect
      .poll(() => Math.round(cardElement(left).getBoundingClientRect().left))
      .toBe(Math.round(before.left));
  });

  test('悬浮的卡拖了一圈又回到原处：不发命令', async () => {
    const { runtime, left } = await renderTwoCards();
    const box = { left: 0.1, top: 0.1, width: 0.2, height: 0.3 };
    await setCardStatus(runtime, left, { status: 'floating', box });
    await expect.poll(() => cardStateOf(runtime, left).status).toBe('floating');
    const dispatch = vi.spyOn(activeCanvasOf(runtime), 'dispatch');
    const header = headerOf(left);
    const from = centerOf(header);
    pressAndDrag(header, from, { x: from.x + 60, y: from.y + 40 });
    movePointer(from);
    releasePointer(from);
    expect(dispatch).not.toHaveBeenCalled();
    expect(cardBoxOf(runtime, left)).toEqual(box);
  });

  test('悬浮的卡挪动失败时回到原处并提示原因', async () => {
    const { runtime, left } = await renderTwoCards();
    await setCardStatus(runtime, left, {
      status: 'floating',
      box: { left: 0.1, top: 0.1, width: 0.2, height: 0.3 },
    });
    await expect.poll(() => cardStateOf(runtime, left).status).toBe('floating');
    const before = cardElement(left).getBoundingClientRect();
    vi.spyOn(activeCanvasOf(runtime), 'dispatch').mockRejectedValueOnce(new Error('挪不过去'));
    const header = headerOf(left);
    const from = centerOf(header);
    const to = { x: from.x + 60, y: from.y + 40 };
    pressAndDrag(header, from, to);
    releasePointer(to);
    await expect.element(toast).toHaveTextContent('操作没成功：挪不过去');
    await expect
      .poll(() => Math.round(cardElement(left).getBoundingClientRect().left))
      .toBe(Math.round(before.left));
  });
});

describe('拖到别处', () => {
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
    expect(cardStateOf(runtime, left)).toMatchObject({ rect: { w: 6, h: 6 } });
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
  test('拖动中卡的边按像素跟着指针走，不是一格一格跳；松手才吸附到格线', async () => {
    const { runtime, left } = await renderTwoCards();
    const handle = handleOf(left, 'e');
    const from = centerOf(handle);
    const to = { x: from.x + 47, y: from.y };
    pressAndDrag(handle, from, to);
    expect(cardElement(left).getAttribute('data-resizing')).toBe('true');
    await expect.poll(areGridDotsShown).toBe('true');
    const dragging = cardElement(left).getBoundingClientRect().width;
    const original = LEFT_CARD.w * TEST_GRID.colPx - CARD_GAP;
    expect(Math.abs(dragging - (original + 47))).toBeLessThanOrEqual(4);
    expect(dragging % TEST_GRID.colPx).not.toBe(0);
    releasePointer(to);
    await expect.poll(() => cardRectOf(runtime, left).w).toBe(8);
    // 吸附到格线也带过渡，等它走完再量
    await expect
      .poll(() => cardElement(left).getBoundingClientRect().width)
      .toBe(8 * TEST_GRID.colPx - CARD_GAP);
    await expect.poll(areGridDotsShown).toBe('false');
  });

  test('拖右边：只有右边跟着走，松手后发命令', async () => {
    const { runtime, left } = await renderTwoCards();
    const handle = handleOf(left, 'e');
    const from = centerOf(handle);
    const to = { x: from.x + 3 * TEST_GRID.colPx, y: from.y };
    pressAndDrag(handle, from, to);
    releasePointer(to);
    await expect.poll(() => cardRectOf(runtime, left)).toEqual({ col: 0, row: 0, w: 9, h: 6 });
    expect(cardElement(left).getAttribute('data-resizing')).toBe('false');
  });

  test('拖到邻居上就停住，不动邻居', async () => {
    const { runtime, left, right } = await renderTwoCards();
    const handle = handleOf(left, 'e');
    const from = centerOf(handle);
    const to = { x: from.x + 20 * TEST_GRID.colPx, y: from.y };
    pressAndDrag(handle, from, to);
    releasePointer(to);
    await expect.poll(() => cardRectOf(runtime, left).w).toBe(10);
    expect(cardRectOf(runtime, right)).toEqual(RIGHT_CARD);
  });

  test('拖上边：往上拖到画布顶就停；最小不小于 4 列 × 3 行', async () => {
    const { runtime, left } = await renderTwoCards();
    await activeCanvasOf(runtime).dispatch('moveCard', {
      cardId: left,
      rect: { col: 0, row: 4, w: 6, h: 6 },
    });
    await expect.poll(() => cardRectOf(runtime, left).row).toBe(4);
    const north = handleOf(left, 'n');
    const upFrom = centerOf(north);
    const upTo = { x: upFrom.x, y: upFrom.y - 10 * TEST_GRID.rowPx };
    pressAndDrag(north, upFrom, upTo);
    releasePointer(upTo);
    await expect.poll(() => cardRectOf(runtime, left)).toEqual({ col: 0, row: 0, w: 6, h: 10 });
    const south = handleOf(left, 's');
    const shrinkFrom = centerOf(south);
    const shrinkTo = { x: shrinkFrom.x, y: shrinkFrom.y - 20 * TEST_GRID.rowPx };
    pressAndDrag(south, shrinkFrom, shrinkTo);
    releasePointer(shrinkTo);
    await expect.poll(() => cardRectOf(runtime, left).h).toBe(3);
  });

  test('拖四个角：按原来的长宽比整体放大缩小，只往右拖高度也跟着长', async () => {
    const { runtime } = await renderWorkbench();
    const only = await placeCard(runtime, LEFT_CARD);
    const handle = handleOf(only, 'se');
    const from = centerOf(handle);
    const to = { x: from.x + 3 * TEST_GRID.colPx, y: from.y };
    pressAndDrag(handle, from, to);
    const box = cardElement(only).getBoundingClientRect();
    const original = {
      width: LEFT_CARD.w * TEST_GRID.colPx - CARD_GAP,
      height: LEFT_CARD.h * TEST_GRID.rowPx - CARD_GAP,
    };
    expect(box.width).toBeGreaterThan(original.width);
    expect(box.height).toBeGreaterThan(original.height);
    expect(box.width / box.height).toBeCloseTo(original.width / original.height, 2);
    releasePointer(to);
    await expect.poll(() => cardRectOf(runtime, only)).toEqual({ col: 0, row: 0, w: 7, h: 7 });
  });

  test('拖角碰到邻居就停，长宽比还是原来的', async () => {
    const { runtime, left, right } = await renderTwoCards();
    const handle = handleOf(left, 'se');
    const from = centerOf(handle);
    const to = { x: from.x + 20 * TEST_GRID.colPx, y: from.y + 10 * TEST_GRID.rowPx };
    pressAndDrag(handle, from, to);
    const box = cardElement(left).getBoundingClientRect();
    expect(Math.round(box.right)).toBe(Math.round(screenLeftOfColumn(10) - CARD_GAP));
    releasePointer(to);
    await expect.poll(() => cardRectOf(runtime, left).w).toBe(10);
    expect(cardRectOf(runtime, right)).toEqual(RIGHT_CARD);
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
    expect(cardRectOf(runtime, left)).toEqual(LEFT_CARD);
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
    expect(cardRectOf(runtime, left)).toEqual(LEFT_CARD);
    expect(cardElement(left).getAttribute('data-resizing')).toBe('false');
    // 回弹也带过渡，等它走完再量
    await expect
      .poll(() => cardElement(left).getBoundingClientRect().width)
      .toBe(LEFT_CARD.w * TEST_GRID.colPx - CARD_GAP);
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
    expect(cardRectOf(runtime, left)).toEqual(LEFT_CARD);
    await expect
      .poll(() => cardElement(left).getBoundingClientRect().width)
      .toBe(LEFT_CARD.w * TEST_GRID.colPx - CARD_GAP);
  });

  test('双击边：往空白处一直伸到碰到邻居', async () => {
    const { runtime, left, right } = await renderTwoCards();
    await userEvent.dblClick(handleOf(left, 'e'));
    await expect.poll(() => cardRectOf(runtime, left).w).toBe(10);
    expect(cardRectOf(runtime, right)).toEqual(RIGHT_CARD);
  });

  test('画布上只有一张卡时照样有缩放把手，也能缩放', async () => {
    const { runtime } = await renderWorkbench();
    const only = await placeCard(runtime, LEFT_CARD);
    expect(cardElement(only).querySelectorAll('[data-edge]')).toHaveLength(8);
    await userEvent.dblClick(handleOf(only, 'e'));
    await expect.poll(() => cardRectOf(runtime, only).w).toBeGreaterThan(LEFT_CARD.w);
  });

  test('固定的卡缩放时不超出画布区', async () => {
    const { runtime, left } = await renderTwoCards();
    await setCardStatus(runtime, left, { status: 'pinned' });
    await expect.poll(() => cardStateOf(runtime, left).status).toBe('pinned');
    await userEvent.dblClick(handleOf(left, 'e'));
    await expect.poll(() => cardRectOf(runtime, left).w).toBe(32);
  });

  test('悬浮的卡按像素缩放，双击把那条边推到画布区的边上', async () => {
    const { runtime, left } = await renderTwoCards();
    await setCardStatus(runtime, left, {
      status: 'floating',
      box: { left: 0.1, top: 0.1, width: 0.2, height: 0.3 },
    });
    await expect.poll(() => cardStateOf(runtime, left).status).toBe('floating');
    const handle = handleOf(left, 'e');
    const from = centerOf(handle);
    const to = { x: from.x + 53, y: from.y };
    pressAndDrag(handle, from, to);
    const dragging = cardElement(left).getBoundingClientRect().width;
    releasePointer(to);
    await expect
      .poll(() => Math.round(cardElement(left).getBoundingClientRect().width))
      .toBe(Math.round(dragging));
    await userEvent.dblClick(handleOf(left, 'e'));
    const areaWidth = canvasViewport().getBoundingClientRect().width;
    await expect
      .poll(() => Math.round(cardElement(left).getBoundingClientRect().width))
      .toBe(Math.round(areaWidth * 0.9));
  });
});
