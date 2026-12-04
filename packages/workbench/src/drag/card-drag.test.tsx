import '@openatelier/ui/theme.css';
import type { GridRect, ResizeEdge, WorkbenchRuntime } from '@openatelier/client-core';
import type { CardId } from '@openatelier/sdk';
import { describe, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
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
  const preview = document.querySelector('[data-drop-preview]');
  return preview?.getBoundingClientRect();
}

function isLifted(cardId: CardId): string | null {
  return cardElement(cardId).getAttribute('data-lifted');
}

function areGridDotsShown(): string | null | undefined {
  return document.querySelector('[data-grid-dots]')?.getAttribute('data-visible');
}

function handleOf(cardId: CardId, edge: ResizeEdge): Element {
  const handle = cardElement(cardId).querySelector(`[data-edge="${edge}"]`);
  if (handle === null) {
    throw new Error(`卡 ${cardId} 没有 ${edge} 把手`);
  }
  return handle;
}

/** 第 `row` 行那张卡在屏幕上的上边缘。 */
function screenTopOfRow(row: number): number {
  return canvasViewport().getBoundingClientRect().top + CARD_GAP + row * TEST_GRID.rowPx;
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

/** 屏幕上第 `col` 列左边那条格线（缝的正中间）。 */
function screenGridLine(col: number): number {
  return screenLeftOfColumn(col) - CARD_GAP / 2;
}

/** 三张卡挨着排：0～6 列、6～12 列，再加一张放在远处等着被拖过来的 6 × 6 的卡。 */
async function renderRowWithMover(): Promise<TwoCards & { readonly mover: CardId }> {
  const { runtime } = await renderWorkbench();
  const left = await placeCard(runtime, LEFT_CARD);
  const right = await placeCard(runtime, { col: 6, row: 0, w: 6, h: 6 });
  const mover = await placeCard(runtime, { col: 20, row: 8, w: 6, h: 6 });
  return { runtime, left, right, mover };
}

/** 按住一张卡的标题栏，把指针拖到 A、B 之间那条缝上（第 `col` 列左边的格线），卡顶对齐第 `row` 行，不松手。 */
function dragPointerToGap(
  runtime: WorkbenchRuntime,
  cardId: CardId,
  target: { readonly col: number; readonly row: number },
): Point {
  const card = cardStateOf(runtime, cardId);
  if (card.status === 'floating') {
    throw new Error('悬浮的卡不按格子算');
  }
  const header = headerOf(cardId);
  const from = centerOf(header);
  const to = {
    x: screenGridLine(target.col),
    y: from.y + (target.row - card.rect.row) * TEST_GRID.rowPx,
  };
  pressAndDrag(header, from, to);
  return to;
}

describe('插进缝里', () => {
  test('指针在两张挨着的卡之间的缝上：卡占后面那张的列，后面的卡动着往右让；松手是一条命令', async () => {
    const { runtime, right, mover } = await renderRowWithMover();
    const dispatch = vi.spyOn(activeCanvasOf(runtime), 'dispatch');
    const dropPoint = dragPointerToGap(runtime, mover, { col: 6, row: 3 });
    await expect.poll(() => previewRect()?.left).toBe(screenLeftOfColumn(6));
    // 被挤开的卡先在界面上让开，模型里还没变
    await expect
      .poll(() => cardElement(right).getBoundingClientRect().left)
      .toBe(screenLeftOfColumn(12));
    expect(cardRectOf(runtime, right).col).toBe(6);
    expect(getComputedStyle(cardElement(right)).transitionProperty).toContain('left');
    expect(getComputedStyle(cardElement(mover)).transitionProperty).toBe('none');
    releasePointer(dropPoint);
    await expect.poll(() => cardRectOf(runtime, mover)).toEqual({ col: 6, row: 3, w: 6, h: 6 });
    expect(cardRectOf(runtime, right).col).toBe(12);
    const moveCommands = dispatch.mock.calls.filter(([command]) => command === 'moveCard');
    expect(moveCommands).toHaveLength(1);
  });

  test('指针在卡贴着画布左边的那条缝上：卡占第 0 列，原来那张往右让，连锁下去', async () => {
    const { runtime, left, right, mover } = await renderRowWithMover();
    const dropPoint = dragPointerToGap(runtime, mover, { col: 0, row: 0 });
    await expect
      .poll(() => cardElement(right).getBoundingClientRect().left)
      .toBe(screenLeftOfColumn(12));
    releasePointer(dropPoint);
    await expect.poll(() => cardRectOf(runtime, mover).col).toBe(0);
    expect(cardRectOf(runtime, left).col).toBe(6);
    expect(cardRectOf(runtime, right).col).toBe(12);
  });

  test('拖动中按 Esc 取消：被挤开的卡全部回原位，不发命令', async () => {
    const { runtime, right, mover } = await renderRowWithMover();
    const dispatch = vi.spyOn(activeCanvasOf(runtime), 'dispatch');
    const rightLeftBefore = cardElement(right).getBoundingClientRect().left;
    dragPointerToGap(runtime, mover, { col: 6, row: 3 });
    await expect
      .poll(() => cardElement(right).getBoundingClientRect().left)
      .toBe(screenLeftOfColumn(12));
    await userEvent.keyboard('{Escape}');
    await expect.poll(() => isLifted(mover)).toBe('false');
    expect(cardElement(mover).style.transform).toBe('');
    await expect.poll(() => cardElement(right).getBoundingClientRect().left).toBe(rightLeftBefore);
    expect(dispatch).not.toHaveBeenCalled();
  });
});

describe('空白处、卡身上', () => {
  test('指针在两张卡之间的空地里：卡落在跟着指针的格子上，身子压到右边那张就把它挤开', async () => {
    const { runtime, left, right } = await renderTwoCards();
    // 指针跟着左边那张卡的标题栏中间走到第 8 列：第 6～10 列是空地
    const dropPoint = dragCardToCell(runtime, left, { col: 5, row: 0 });
    await expect.poll(() => previewRect()?.left).toBe(screenLeftOfColumn(5));
    expect(headerOf(right).getAttribute('data-merge-target')).toBe('false');
    releasePointer(dropPoint);
    await expect.poll(() => cardRectOf(runtime, left).col).toBe(5);
    expect(activeCanvasOf(runtime).getState().cards).toHaveLength(2);
    expect(cardRectOf(runtime, right).col).toBe(11);
  });

  test('指针在别的卡的卡身上：没有落点框，谁都不挤；松手回原处，不发命令', async () => {
    const { runtime, left, right } = await renderTwoCards();
    const dispatch = vi.spyOn(activeCanvasOf(runtime), 'dispatch');
    const dropPoint = dragCardToCell(runtime, left, { col: 10, row: 3 });
    await expect.poll(() => isLifted(left)).toBe('true');
    expect(previewRect()).toBeUndefined();
    expect(cardElement(right).getBoundingClientRect().left).toBe(screenLeftOfColumn(10));
    releasePointer(dropPoint);
    await expect.poll(() => isLifted(left)).toBe('false');
    expect(cardRectOf(runtime, left)).toEqual(LEFT_CARD);
    expect(dispatch).not.toHaveBeenCalled();
  });

  test('固定的卡不参与挤占：普通卡的身子压到它也不会把它挤开', async () => {
    const { runtime, left, right } = await renderTwoCards({ col: 10, row: 8, w: 6, h: 6 });
    await setCardStatus(runtime, right, { status: 'pinned' });
    const pinnedLeft = cardElement(right).getBoundingClientRect().left;
    const dropPoint = dragCardToCell(runtime, left, { col: 10, row: 6 });
    await expect.poll(() => previewRect()?.left).toBe(screenLeftOfColumn(10));
    expect(cardElement(right).getBoundingClientRect().left).toBe(pinnedLeft);
    releasePointer(dropPoint);
    await expect.poll(() => cardRectOf(runtime, left).col).toBe(10);
    expect(cardStateOf(runtime, right)).toMatchObject({
      status: 'pinned',
      rect: { col: 10, row: 8, w: 6, h: 6 },
    });
  });
});

describe('标题栏上合并', () => {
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

  test('标题栏两头半列以内算缝：横着扫过去先看到插进去，进到标题栏中间才变成合并', async () => {
    const { runtime, right, mover } = await renderRowWithMover();
    const header = headerOf(mover);
    const from = centerOf(header);
    const y = centerOf(headerOf(right)).y;
    pressAndDrag(header, from, { x: screenGridLine(6) + 5, y });
    await expect.poll(() => previewRect()?.left).toBe(screenLeftOfColumn(6));
    expect(headerOf(right).getAttribute('data-merge-target')).toBe('false');
    movePointer({ x: screenGridLine(9), y });
    await expect.poll(() => headerOf(right).getAttribute('data-merge-target')).toBe('true');
    expect(previewRect()).toBeUndefined();
    releasePointer({ x: screenGridLine(9), y });
    await expect.poll(() => cardStateOf(runtime, right).tabs).toHaveLength(2);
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

  test('固定的卡拖到画布区右边以外：整张卡停在画布区右边，不出屏幕', async () => {
    const { runtime, left } = await renderTwoCards();
    await setCardStatus(runtime, left, { status: 'pinned' });
    await expect.poll(() => cardStateOf(runtime, left).status).toBe('pinned');
    const dropPoint = dragCardToCell(runtime, left, { col: 28, row: 0 });
    await expect.poll(() => previewRect()?.left).toBe(screenLeftOfColumn(26));
    releasePointer(dropPoint);
    await expect.poll(() => cardRectOf(runtime, left).col).toBe(26);
  });

  test('固定的卡插进缝会把别的固定卡挤出画布区：落点框是放不下的样子，松手回原处', async () => {
    const { runtime, left, right } = await renderTwoCards({ col: 26, row: 0, w: 6, h: 6 });
    await setCardStatus(runtime, left, { status: 'pinned' });
    await setCardStatus(runtime, right, { status: 'pinned' });
    await expect.poll(() => cardStateOf(runtime, right).status).toBe('pinned');
    const dropPoint = dragPointerToGap(runtime, left, { col: 26, row: 0 });
    await expect
      .poll(() => document.querySelector('[data-drop-preview]')?.getAttribute('data-blocked'))
      .toBe('true');
    expect(cardElement(right).getBoundingClientRect().left).toBe(screenLeftOfColumn(26));
    releasePointer(dropPoint);
    await expect.poll(() => isLifted(left)).toBe('false');
    expect(cardRectOf(runtime, left)).toEqual(LEFT_CARD);
    expect(cardRectOf(runtime, right).col).toBe(26);
  });

  test('悬浮的卡拖到别的卡的标题栏上：提示「松手并成页签」，松手后并进去', async () => {
    const { runtime, left, right } = await renderTwoCards();
    await setCardStatus(runtime, left, {
      status: 'floating',
      box: { left: 0.4, top: 0.5, width: 0.25, height: 0.3 },
    });
    await expect.poll(() => cardStateOf(runtime, left).status).toBe('floating');
    const header = headerOf(left);
    const target = centerOf(headerOf(right));
    pressAndDrag(header, centerOf(header), target);
    await expect.poll(() => headerOf(right).getAttribute('data-merge-target')).toBe('true');
    releasePointer(target);
    await expect.poll(() => activeCanvasOf(runtime).getState().cards).toHaveLength(1);
    expect(cardStateOf(runtime, right)).toMatchObject({ status: 'normal', rect: RIGHT_CARD });
    expect(cardStateOf(runtime, right).tabs).toHaveLength(2);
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

  test('拖右边伸进邻居：邻居动着往右让开，松手后是一条命令', async () => {
    const { runtime, left, right } = await renderTwoCards();
    const dispatch = vi.spyOn(activeCanvasOf(runtime), 'dispatch');
    const handle = handleOf(left, 'e');
    const from = centerOf(handle);
    const to = { x: from.x + 8 * TEST_GRID.colPx, y: from.y };
    pressAndDrag(handle, from, to);
    await expect
      .poll(() => cardElement(right).getBoundingClientRect().left)
      .toBe(screenLeftOfColumn(14));
    expect(cardRectOf(runtime, right)).toEqual(RIGHT_CARD);
    releasePointer(to);
    await expect.poll(() => cardRectOf(runtime, left).w).toBe(14);
    expect(cardRectOf(runtime, right).col).toBe(14);
    const resizeCommands = dispatch.mock.calls.filter(([command]) => command === 'resizeCard');
    expect(resizeCommands).toHaveLength(1);
  });

  test('拖左边往左扩：挡路的卡往左让，顶到画布左边就由近到远缩小，缩到最小就停', async () => {
    const { runtime } = await renderWorkbench();
    const far = await placeCard(runtime, { col: 0, row: 0, w: 6, h: 6 });
    const near = await placeCard(runtime, { col: 6, row: 0, w: 6, h: 6 });
    const grower = await placeCard(runtime, { col: 12, row: 0, w: 6, h: 6 });
    const handle = handleOf(grower, 'w');
    const from = centerOf(handle);
    const to = { x: from.x - 10 * TEST_GRID.colPx, y: from.y };
    pressAndDrag(handle, from, to);
    // 两张都缩到 4 列：这张卡的左边最远到第 8 列
    await expect
      .poll(() => cardElement(grower).getBoundingClientRect().left)
      .toBe(screenLeftOfColumn(8));
    await expect
      .poll(() => cardElement(near).getBoundingClientRect().width)
      .toBe(4 * TEST_GRID.colPx - CARD_GAP);
    releasePointer(to);
    await expect.poll(() => cardRectOf(runtime, grower)).toEqual({ col: 8, row: 0, w: 10, h: 6 });
    expect(cardRectOf(runtime, near)).toEqual({ col: 4, row: 0, w: 4, h: 6 });
    expect(cardRectOf(runtime, far)).toEqual({ col: 0, row: 0, w: 4, h: 6 });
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

  test('拖角：竖着碰到下面的邻居就停，横着照样把右边的卡挤开，长宽比不变', async () => {
    const { runtime, left, right } = await renderTwoCards({ col: 7, row: 0, w: 6, h: 6 });
    const below = await placeCard(runtime, { col: 0, row: 8, w: 6, h: 6 });
    const handle = handleOf(left, 'se');
    const from = centerOf(handle);
    const to = { x: from.x + 20 * TEST_GRID.colPx, y: from.y + 10 * TEST_GRID.rowPx };
    pressAndDrag(handle, from, to);
    const box = cardElement(left).getBoundingClientRect();
    expect(Math.round(box.bottom)).toBe(Math.round(screenTopOfRow(8) - CARD_GAP));
    releasePointer(to);
    await expect.poll(() => cardRectOf(runtime, left)).toEqual({ col: 0, row: 0, w: 8, h: 8 });
    expect(cardRectOf(runtime, right).col).toBe(8);
    expect(cardRectOf(runtime, below)).toEqual({ col: 0, row: 8, w: 6, h: 6 });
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
