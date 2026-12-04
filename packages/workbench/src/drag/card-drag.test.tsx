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
import { CARD_GAP } from '../canvas/grid-geometry.ts';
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

  test('落不下的时候卡是滑回原处的，不是一下子跳回去', async () => {
    const { runtime, left, right } = await renderTwoCards();
    // 指针停在右边那张卡的合并区里，没停够就松手：卡要滑回原处
    const dropPoint = dragPointerInto(runtime, left, {
      target: right,
      fromEdge: 'left',
      depth: 0.3,
    });
    await expect.poll(() => mergeStateOf(right)).toBe('pending');
    const liftedBox = cardElement(left).getBoundingClientRect();
    expect(liftedBox.left).not.toBe(screenLeftOfColumn(LEFT_CARD.col));
    releasePointer(dropPoint);
    // 松手那一下还停在眼前的位置，位置的过渡开着：接下来才滑回去
    const justDropped = cardElement(left).getBoundingClientRect();
    expect(Math.round(justDropped.left)).toBe(Math.round(liftedBox.left));
    expect(getComputedStyle(cardElement(left)).transitionProperty).toContain('left');
    await expect
      .poll(() => Math.round(cardElement(left).getBoundingClientRect().left))
      .toBe(Math.round(screenLeftOfColumn(LEFT_CARD.col)));
    expect(cardRectOf(runtime, left)).toEqual(LEFT_CARD);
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

/** 三张卡挨着排：0～6 列、6～12 列，再加一张放在远处等着被拖过来的 6 × 6 的卡。 */
async function renderRowWithMover(): Promise<TwoCards & { readonly mover: CardId }> {
  const { runtime } = await renderWorkbench();
  const left = await placeCard(runtime, LEFT_CARD);
  const right = await placeCard(runtime, { col: 6, row: 0, w: 6, h: 6 });
  const mover = await placeCard(runtime, { col: 20, row: 8, w: 6, h: 6 });
  return { runtime, left, right, mover };
}

/** 一张卡在屏幕上横向的几个位置：左边缘、右边缘、离某条边多远的地方。 */
function screenSpanOf(runtime: WorkbenchRuntime, cardId: CardId): { left: number; right: number } {
  const card = cardStateOf(runtime, cardId);
  if (card.status === 'floating') {
    throw new Error('悬浮的卡不按格子算');
  }
  return {
    left: screenLeftOfColumn(card.rect.col),
    right: screenLeftOfColumn(card.rect.col + card.rect.w) - CARD_GAP,
  };
}

/** 目标卡上「从 `fromEdge` 进来、再走 `depth` 比例的卡宽」那一点；0.5 在合并区里，0.9 在插入区。 */
function pointInCard(
  runtime: WorkbenchRuntime,
  target: CardId,
  place: { readonly fromEdge: 'left' | 'right'; readonly depth: number },
): Point {
  const span = screenSpanOf(runtime, target);
  const width = span.right - span.left;
  const offset = place.depth * width;
  return {
    x: place.fromEdge === 'right' ? span.right - offset : span.left + offset,
    y: centerOf(headerOf(target)).y,
  };
}

/**
 * 按住一张卡的标题栏，把指针拖到目标卡上：`fromEdge` 是从哪边进来，`depth` 是离那条边多远（占卡宽的比例）。
 * 不松手，返回指针停在哪。
 */
function dragPointerInto(
  runtime: WorkbenchRuntime,
  dragged: CardId,
  landing: { readonly target: CardId; readonly fromEdge: 'left' | 'right'; readonly depth: number },
): Point {
  const header = headerOf(dragged);
  const to = pointInCard(runtime, landing.target, landing);
  pressAndDrag(header, centerOf(header), to);
  return to;
}

/** 等合并的高亮亮满（停够 0.3 秒）。 */
async function expectMergeReady(cardId: CardId): Promise<void> {
  await expect
    .poll(() =>
      cardElement(cardId).querySelector('[data-merge-target]')?.getAttribute('data-merge-target'),
    )
    .toBe('ready');
}

function mergeStateOf(cardId: CardId): string | null | undefined {
  return cardElement(cardId)
    .querySelector('[data-merge-target]')
    ?.getAttribute('data-merge-target');
}

describe('插到远端那一边', () => {
  test('往左拖进挨着的卡的远端 1/3：两张卡互换，后面的卡动着让开；松手是一条命令', async () => {
    const { runtime, left, right, mover } = await renderRowWithMover();
    const dispatch = vi.spyOn(activeCanvasOf(runtime), 'dispatch');
    // mover 从右边进 right，走到它左边 1 列处：远端是插到 right 前面
    const dropPoint = dragPointerInto(runtime, mover, {
      target: right,
      fromEdge: 'right',
      depth: 0.9,
    });
    await expect.poll(() => previewRect()?.left).toBe(screenLeftOfColumn(6));
    // 要让位的卡先在界面上挪开，模型里还没变
    await expect
      .poll(() => cardElement(right).getBoundingClientRect().left)
      .toBe(screenLeftOfColumn(12));
    expect(cardRectOf(runtime, right).col).toBe(6);
    expect(getComputedStyle(cardElement(right)).transitionProperty).toContain('left');
    releasePointer(dropPoint);
    await expect.poll(() => cardRectOf(runtime, mover)).toEqual({ col: 6, row: 0, w: 6, h: 6 });
    expect(cardRectOf(runtime, right).col).toBe(12);
    expect(cardRectOf(runtime, left).col).toBe(0);
    const insertCommands = dispatch.mock.calls.filter(([command]) => command === 'insertCard');
    expect(insertCommands).toHaveLength(1);
  });

  test('这一排里隔着一张往左插：中间的卡依次让一格', async () => {
    const { runtime, left, right } = await renderRowWithMover();
    const mover = await placeCard(runtime, { col: 12, row: 0, w: 6, h: 6 });
    const dropPoint = dragPointerInto(runtime, mover, {
      target: left,
      fromEdge: 'right',
      depth: 0.9,
    });
    releasePointer(dropPoint);
    await expect.poll(() => cardRectOf(runtime, mover).col).toBe(0);
    expect(cardRectOf(runtime, left).col).toBe(6);
    expect(cardRectOf(runtime, right).col).toBe(12);
  });

  test('拖动中按 Esc 取消：让开的卡全部回原位，不发命令', async () => {
    const { runtime, right, mover } = await renderRowWithMover();
    const dispatch = vi.spyOn(activeCanvasOf(runtime), 'dispatch');
    const rightLeftBefore = cardElement(right).getBoundingClientRect().left;
    dragPointerInto(runtime, mover, { target: right, fromEdge: 'right', depth: 0.9 });
    await expect
      .poll(() => cardElement(right).getBoundingClientRect().left)
      .toBe(screenLeftOfColumn(12));
    await userEvent.keyboard('{Escape}');
    await expect.poll(() => isLifted(mover)).toBe('false');
    await expect.poll(() => cardElement(right).getBoundingClientRect().left).toBe(rightLeftBefore);
    expect(dispatch).not.toHaveBeenCalled();
  });
});

describe('空白处', () => {
  test('落点压到别的卡：吸到附近放得下的地方，谁都不挤', async () => {
    const { runtime, left, right } = await renderTwoCards();
    // 左边那张往右挪 5 列：第 5～11 列压到了第 10 列起的右边那张，落点吸回第 4 列
    const dropPoint = dragCardToCell(runtime, left, { col: 5, row: 0 });
    await expect.poll(() => previewRect()?.left).toBe(screenLeftOfColumn(4));
    expect(mergeStateOf(right)).toBeUndefined();
    releasePointer(dropPoint);
    await expect.poll(() => cardRectOf(runtime, left).col).toBe(4);
    expect(activeCanvasOf(runtime).getState().cards).toHaveLength(2);
    expect(cardRectOf(runtime, right).col).toBe(10);
  });

  test('刚拖起来、指针还在自己原来的位置：别的卡不动，落点就在原处', async () => {
    const { runtime, left, right } = await renderTwoCards({ col: 6, row: 0, w: 6, h: 6 });
    const rightLeftBefore = cardElement(right).getBoundingClientRect().left;
    const header = headerOf(left);
    const from = centerOf(header);
    pressAndDrag(header, from, { x: from.x - 6, y: from.y });
    await expect.poll(() => isLifted(left)).toBe('true');
    expect(previewRect()?.left).toBe(screenLeftOfColumn(0));
    expect(cardElement(right).getBoundingClientRect().left).toBe(rightLeftBefore);
    releasePointer({ x: from.x - 6, y: from.y });
    await expect.poll(() => isLifted(left)).toBe('false');
    expect(cardRectOf(runtime, left)).toEqual(LEFT_CARD);
  });

  test('固定的卡不参与挤占：普通卡落在它那一片也不会把它挤开', async () => {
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

describe('合并', () => {
  test('指针停在目标卡的近端 2/3：整张卡亮起，停够才显示「松手并成页签」；松手后并成一张', async () => {
    const { runtime, left, right } = await renderTwoCards();
    const dropPoint = dragPointerInto(runtime, left, {
      target: right,
      fromEdge: 'left',
      depth: 0.3,
    });
    await expect.poll(() => mergeStateOf(right)).toBe('pending');
    await expectMergeReady(right);
    await expect.element(cardLocator(right).getByText('松手并成页签')).toBeVisible();
    expect(previewRect()).toBeUndefined();
    expect(cardElement(right).getBoundingClientRect().left).toBe(screenLeftOfColumn(10));
    releasePointer(dropPoint);
    await expect.poll(() => activeCanvasOf(runtime).getState().cards).toHaveLength(1);
    const merged = cardStateOf(runtime, right);
    expect(merged.tabs).toHaveLength(2);
    await expect.poll(() => cardLocator(right).getByRole('tab').elements()).toHaveLength(2);
  });

  test('没停够就松手：不合并，卡回原处', async () => {
    const { runtime, left, right } = await renderTwoCards();
    const dispatch = vi.spyOn(activeCanvasOf(runtime), 'dispatch');
    const dropPoint = dragPointerInto(runtime, left, {
      target: right,
      fromEdge: 'left',
      depth: 0.3,
    });
    await expect.poll(() => mergeStateOf(right)).toBe('pending');
    releasePointer(dropPoint);
    await expect.poll(() => isLifted(left)).toBe('false');
    expect(activeCanvasOf(runtime).getState().cards).toHaveLength(2);
    expect(cardRectOf(runtime, left)).toEqual(LEFT_CARD);
    expect(dispatch).not.toHaveBeenCalled();
  });

  test('从右边进来横着扫过去：先是合并区，越过 2/3 才变成插进去', async () => {
    const { runtime, right, mover } = await renderRowWithMover();
    const header = headerOf(mover);
    const shallow = pointInCard(runtime, right, { fromEdge: 'right', depth: 0.2 });
    pressAndDrag(header, centerOf(header), shallow);
    await expect.poll(() => mergeStateOf(right)).toBe('pending');
    expect(previewRect()).toBeUndefined();
    const deep = pointInCard(runtime, right, { fromEdge: 'right', depth: 0.9 });
    movePointer(deep);
    await expect.poll(() => previewRect()?.left).toBe(screenLeftOfColumn(6));
    expect(mergeStateOf(right)).toBeUndefined();
    releasePointer(deep);
    await expect.poll(() => cardRectOf(runtime, mover).col).toBe(6);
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

  test('固定的卡落点压到别的固定卡、附近又放不下：落点框变红，松手回原处', async () => {
    // 一张占满左边 6 列、整个高度的固定卡；再把一张 20 列宽的固定卡往它身上拖：附近 2 格以内都放不下
    const { runtime } = await renderWorkbench();
    const blocker = await placeCard(runtime, { col: 0, row: 0, w: 6, h: 16 });
    const wide = await placeCard(runtime, { col: 10, row: 0, w: 20, h: 6 });
    await setCardStatus(runtime, blocker, { status: 'pinned' });
    await setCardStatus(runtime, wide, { status: 'pinned' });
    await expect.poll(() => cardStateOf(runtime, wide).status).toBe('pinned');
    const dropPoint = dragCardToCell(runtime, wide, { col: 3, row: 0 });
    await expect
      .poll(() => document.querySelector('[data-drop-preview]')?.getAttribute('data-blocked'))
      .toBe('true');
    expect(cardElement(blocker).getBoundingClientRect().left).toBe(screenLeftOfColumn(0));
    releasePointer(dropPoint);
    await expect.poll(() => isLifted(wide)).toBe('false');
    expect(cardRectOf(runtime, wide)).toEqual({ col: 10, row: 0, w: 20, h: 6 });
    expect(cardRectOf(runtime, blocker).col).toBe(0);
  });

  test('悬浮的卡拖到别的卡上停一下：整张卡亮起，松手后并进去', async () => {
    const { runtime, left, right } = await renderTwoCards();
    await setCardStatus(runtime, left, {
      status: 'floating',
      box: { left: 0.4, top: 0.5, width: 0.25, height: 0.3 },
    });
    await expect.poll(() => cardStateOf(runtime, left).status).toBe('floating');
    const header = headerOf(left);
    const target = centerOf(headerOf(right));
    pressAndDrag(header, centerOf(header), target);
    await expectMergeReady(right);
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
