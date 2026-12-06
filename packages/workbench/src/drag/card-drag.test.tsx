import '@openatelier/ui/theme.css';
import type { GridRect, InsertSide, ResizeEdge, WorkbenchRuntime } from '@openatelier/client-core';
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
// 指针落在缝里、往卡这边多少像素：在缝的感应带里，又不碰到别的缝
const INTO_SEAM_PX = 2;
// 区要停多久才生效里最长的（卡中间 0.15 秒），多等一点
const SETTLE_LONGEST_MS = 250;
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
    expect(cardElement(left).style.translate).toBe('');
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
    expect(cardElement(left).style.translate).toBe('');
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

/** 目标卡上「从 `fromEdge` 进来、再走 `depth` 比例的卡宽」那一点，在标题栏那一高；0.3～0.7 在合并区里。 */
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

/** 等合并的高亮亮满：先停 0.15 秒算进合并区，再停 0.35 秒。 */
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

/** 目标卡某道缝里、往卡这边 2 像素的一点：竖缝在标题栏那一高，横缝在卡左右的正中。 */
function seamPoint(runtime: WorkbenchRuntime, target: CardId, side: InsertSide): Point {
  const card = cardStateOf(runtime, target);
  if (card.status === 'floating') {
    throw new Error('悬浮的卡没有缝');
  }
  const { col, row, w, h } = card.rect;
  const halfGap = CARD_GAP / 2;
  const box = {
    left: screenLeftOfColumn(col) - halfGap,
    right: screenLeftOfColumn(col + w) - halfGap,
    top: screenTopOfRow(row) - halfGap,
    bottom: screenTopOfRow(row + h) - halfGap,
  };
  const headerY = centerOf(headerOf(target)).y;
  const middleX = (box.left + box.right) / 2;
  const points: Record<InsertSide, Point> = {
    left: { x: box.left + INTO_SEAM_PX, y: headerY },
    right: { x: box.right - INTO_SEAM_PX, y: headerY },
    top: { x: middleX, y: box.top + INTO_SEAM_PX },
    bottom: { x: middleX, y: box.bottom - INTO_SEAM_PX },
  };
  return points[side];
}

/** 按住一张卡的标题栏拖到目标卡的一道缝上，不松手；返回指针停在哪。 */
function dragOntoSeam(
  runtime: WorkbenchRuntime,
  dragged: CardId,
  seam: { readonly target: CardId; readonly side: InsertSide },
): Point {
  const header = headerOf(dragged);
  const to = seamPoint(runtime, seam.target, seam.side);
  pressAndDrag(header, centerOf(header), to);
  return to;
}

function anchorLayer(): Element | null {
  return document.querySelector('[data-seam-anchors]');
}

/** 按住一张卡的标题栏拖到某一点，不松手。 */
function dragOntoPoint(dragged: CardId, to: Point): void {
  const header = headerOf(dragged);
  pressAndDrag(header, centerOf(header), to);
}

function activeSeam(): string | null | undefined {
  return document.querySelector('[data-active-seam]')?.getAttribute('data-active-seam');
}

describe('插到缝里', () => {
  test('停在挨着的卡左边那道缝上：缝亮成一整条，落点框在缝里，目标卡动着让开；松手是一条命令', async () => {
    const { runtime, left, right, mover } = await renderRowWithMover();
    const dispatch = vi.spyOn(activeCanvasOf(runtime), 'dispatch');
    const dropPoint = dragOntoSeam(runtime, mover, { target: right, side: 'left' });
    await expect.poll(() => activeSeam()).toBe(`${right}:left`);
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
    const dropCommands = dispatch.mock.calls.filter(([command]) => command === 'dropCard');
    expect(dropCommands).toHaveLength(1);
    expect(activeSeam()).toBeUndefined();
  });

  test('第一排第二张插到第二排第一张前面：第二排往右让，第一排后面的往左补上', async () => {
    const { runtime } = await renderWorkbench();
    const first = await placeCard(runtime, { col: 0, row: 0, w: 6, h: 6 });
    const second = await placeCard(runtime, { col: 6, row: 0, w: 6, h: 6 });
    const third = await placeCard(runtime, { col: 12, row: 0, w: 6, h: 6 });
    const below = await placeCard(runtime, { col: 0, row: 6, w: 6, h: 6 });
    const belowNext = await placeCard(runtime, { col: 6, row: 6, w: 6, h: 6 });
    const dropPoint = dragOntoSeam(runtime, second, { target: below, side: 'left' });
    await expect.poll(() => activeSeam()).toBe(`${below}:left`);
    // 拿起来以后，第一排后面那张往左补上了
    await expect
      .poll(() => cardElement(third).getBoundingClientRect().left)
      .toBe(screenLeftOfColumn(6));
    releasePointer(dropPoint);
    await expect.poll(() => cardRectOf(runtime, second)).toEqual({ col: 0, row: 6, w: 6, h: 6 });
    expect(cardRectOf(runtime, below).col).toBe(6);
    expect(cardRectOf(runtime, belowNext).col).toBe(12);
    expect(cardRectOf(runtime, first).col).toBe(0);
    expect(cardRectOf(runtime, third).col).toBe(6);
  });

  test('一列上下两张：下面那张拖到上面那张顶上的缝里，两张换位', async () => {
    const { runtime } = await renderWorkbench();
    const upper = await placeCard(runtime, { col: 0, row: 0, w: 6, h: 6 });
    const lower = await placeCard(runtime, { col: 0, row: 6, w: 6, h: 6 });
    const dropPoint = dragOntoSeam(runtime, lower, { target: upper, side: 'top' });
    await expect.poll(() => activeSeam()).toBe(`${upper}:top`);
    releasePointer(dropPoint);
    await expect.poll(() => cardRectOf(runtime, lower)).toEqual({ col: 0, row: 0, w: 6, h: 6 });
    expect(cardRectOf(runtime, upper)).toEqual({ col: 0, row: 6, w: 6, h: 6 });
  });

  test('拿起来以后每张普通卡四条边的缝里一个短线，下面放不下的没有下边那道；对着一道缝时别的淡掉', async () => {
    const { runtime } = await renderWorkbench();
    await placeCard(runtime, { col: 0, row: 0, w: 6, h: 6 });
    // 12 行高：底下再放 6 行高的被拖的卡就超出 16 行，没有下边那道缝
    const tall = await placeCard(runtime, { col: 8, row: 0, w: 6, h: 12 });
    const mover = await placeCard(runtime, { col: 20, row: 8, w: 6, h: 6 });
    dragCardToCell(runtime, mover, { col: 22, row: 8 });
    await expect
      .poll(() => anchorLayer()?.querySelectorAll('i:not([data-active-seam])').length)
      .toBe(4 + 3);
    expect(anchorLayer()?.getAttribute('data-dim')).toBe('false');
    movePointer(seamPoint(runtime, tall, 'left'));
    await expect.poll(() => anchorLayer()?.getAttribute('data-dim')).toBe('true');
    expect(activeSeam()).toBe(`${tall}:left`);
    await userEvent.keyboard('{Escape}');
    await expect.poll(() => anchorLayer()).toBeNull();
  });

  test('拖动中按 Esc 取消：让开的卡全部回原位，不发命令', async () => {
    const { runtime, right, mover } = await renderRowWithMover();
    const dispatch = vi.spyOn(activeCanvasOf(runtime), 'dispatch');
    const rightLeftBefore = cardElement(right).getBoundingClientRect().left;
    dragOntoSeam(runtime, mover, { target: right, side: 'left' });
    await expect
      .poll(() => cardElement(right).getBoundingClientRect().left)
      .toBe(screenLeftOfColumn(12));
    await userEvent.keyboard('{Escape}');
    await expect.poll(() => isLifted(mover)).toBe('false');
    await expect.poll(() => cardElement(right).getBoundingClientRect().left).toBe(rightLeftBefore);
    expect(dispatch).not.toHaveBeenCalled();
  });
});

describe('目标不跑、让出来的空位站得住（需求 0014）', () => {
  test('拿起 A 往右拖到紧挨着的 B 中间：B 不被挪走，染绿的是 B', async () => {
    const { runtime, left, right } = await renderTwoCards({ col: 6, row: 0, w: 6, h: 6 });
    const rightLeftBefore = cardElement(right).getBoundingClientRect().left;
    dragPointerInto(runtime, left, { target: right, fromEdge: 'left', depth: 0.5 });
    await expect.poll(() => mergeStateOf(right)).toBe('pending');
    expect(cardElement(right).getBoundingClientRect().left).toBe(rightLeftBefore);
  });

  test('停在 B 左缝让出空位后往落点框里挪：还是插在 B 前面，B 不滑回来；到让开以后的 B 中间是并进 B', async () => {
    const { runtime, right, mover } = await renderRowWithMover();
    dragOntoSeam(runtime, mover, { target: right, side: 'left' });
    await expect.poll(() => activeSeam()).toBe(`${right}:left`);
    await expect
      .poll(() => cardElement(right).getBoundingClientRect().left)
      .toBe(screenLeftOfColumn(12));
    const slot = previewRect();
    if (slot === undefined) {
      throw new Error('没有落点框');
    }
    movePointer({ x: slot.left + slot.width / 2, y: slot.top + slot.height / 2 });
    // 停够了合并区生效的时间，还是插入
    await new Promise((resolve) => setTimeout(resolve, SETTLE_LONGEST_MS));
    expect(activeSeam()).toBe(`${right}:left`);
    expect(mergeStateOf(right)).toBeUndefined();
    const moved = cardElement(right).getBoundingClientRect();
    movePointer({ x: moved.left + moved.width / 2, y: moved.top + moved.height / 2 });
    await expect.poll(() => mergeStateOf(right)).toBe('pending');
    expect(cardElement(right).getBoundingClientRect().left).toBe(screenLeftOfColumn(12));
  });

  test('大卡拿起来缩到 300 × 220 以内；松手变回原来的大小', async () => {
    const { runtime } = await renderWorkbench();
    const big = await placeCard(runtime, { col: 0, row: 0, w: 16, h: 12 });
    const dropPoint = dragCardToCell(runtime, big, { col: 4, row: 2 });
    await expect.poll(() => Math.round(cardElement(big).getBoundingClientRect().height)).toBe(220);
    expect(cardElement(big).getBoundingClientRect().width).toBeLessThanOrEqual(300);
    releasePointer(dropPoint);
    await expect.poll(() => cardRectOf(runtime, big)).toEqual({ col: 4, row: 2, w: 16, h: 12 });
    await expect
      .poll(() => cardElement(big).getBoundingClientRect().width)
      .toBe(16 * TEST_GRID.colPx - CARD_GAP);
  });

  test('亮起来的那道缝画在拖着的卡上面', async () => {
    const { runtime, right, mover } = await renderRowWithMover();
    dragOntoSeam(runtime, mover, { target: right, side: 'left' });
    await expect.poll(() => activeSeam()).toBe(`${right}:left`);
    const bar = document.querySelector('[data-active-seam]');
    const barLayer = bar === null ? 0 : Number(getComputedStyle(bar).zIndex);
    expect(barLayer).toBeGreaterThan(Number(getComputedStyle(cardElement(mover)).zIndex));
  });
});

describe('画布区外面的一圈也算边（需求 0023）', () => {
  test('拖到第一排上面冲进了顶栏：还是插到那张卡上面', async () => {
    const { runtime } = await renderWorkbench();
    const top = await placeCard(runtime, { col: 0, row: 0, w: 6, h: 6 });
    const mover = await placeCard(runtime, { col: 10, row: 8, w: 6, h: 6 });
    const area = canvasViewport().getBoundingClientRect();
    const intoTitlebar = { x: seamPoint(runtime, top, 'top').x, y: area.top - 20 };
    dragOntoPoint(mover, intoTitlebar);
    await expect.poll(() => activeSeam()).toBe(`${top}:top`);
  });

  test('拖动中顶栏不当窗口拖动区，松手后恢复：Mac 客户端里指针进了顶栏拖动也不会断', async () => {
    const { runtime } = await renderWorkbench();
    const mover = await placeCard(runtime, { col: 10, row: 8, w: 6, h: 6 });
    const titlebar = page.getByRole('banner').element();
    const regionOf = (): string => {
      const style = getComputedStyle(titlebar);
      return style.getPropertyValue('app-region') || style.getPropertyValue('-webkit-app-region');
    };
    expect(regionOf()).toBe('drag');
    const header = centerOf(headerOf(mover));
    const point = { x: header.x + 40, y: header.y };
    dragOntoPoint(mover, point);
    await expect.poll(regionOf).toBe('no-drag');
    releasePointer(point);
    await expect.poll(regionOf).toBe('drag');
  });

  test('拖到状态栏上：落点贴着画布底边', async () => {
    const { runtime } = await renderWorkbench();
    const mover = await placeCard(runtime, { col: 10, row: 2, w: 6, h: 6 });
    const area = canvasViewport().getBoundingClientRect();
    const header = centerOf(headerOf(mover));
    const toStatusBar = { x: header.x, y: area.bottom + 10 };
    dragOntoPoint(mover, toStatusBar);
    await expect.poll(() => previewRect()?.bottom).toBe(screenTopOfRow(16) - CARD_GAP);
  });

  test('拖到左边窄条的按钮上：算画布外，没有落点，松手回原处', async () => {
    const { runtime, left } = await renderTwoCards();
    const dispatch = vi.spyOn(activeCanvasOf(runtime), 'dispatch');
    const railButton = page
      .getByRole('button', { name: '画布 1' })
      .element()
      .getBoundingClientRect();
    const onRail = { x: railButton.left + railButton.width / 2, y: centerOf(headerOf(left)).y };
    dragOntoPoint(left, onRail);
    await expect.poll(() => isLifted(left)).toBe('true');
    expect(previewRect()).toBeUndefined();
    releasePointer(onRail);
    await expect.poll(() => isLifted(left)).toBe('false');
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

  test('旁边没有卡补过来：往旁边挪两格，卡就挪过去', async () => {
    const { runtime, left } = await renderTwoCards();
    const dropPoint = dragCardToCell(runtime, left, { col: 2, row: 1 });
    await expect.poll(() => previewRect()?.left).toBe(screenLeftOfColumn(2));
    releasePointer(dropPoint);
    await expect.poll(() => cardRectOf(runtime, left)).toEqual({ col: 2, row: 1, w: 6, h: 6 });
  });

  test('拿起来时紧挨着的卡不动；指针还在原来那块里：落点框在原处，松手不发命令', async () => {
    const { runtime, left, right } = await renderTwoCards({ col: 6, row: 0, w: 6, h: 6 });
    const dispatch = vi.spyOn(activeCanvasOf(runtime), 'dispatch');
    const rightLeftBefore = cardElement(right).getBoundingClientRect().left;
    const header = headerOf(left);
    const from = centerOf(header);
    pressAndDrag(header, from, { x: from.x - 6, y: from.y });
    await expect.poll(() => isLifted(left)).toBe('true');
    await expect.poll(() => previewRect()?.left).toBe(screenLeftOfColumn(0));
    expect(cardElement(right).getBoundingClientRect().left).toBe(rightLeftBefore);
    releasePointer({ x: from.x - 6, y: from.y });
    await expect.poll(() => isLifted(left)).toBe('false');
    expect(cardRectOf(runtime, left)).toEqual(LEFT_CARD);
    expect(dispatch).not.toHaveBeenCalled();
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

function mergeBadge(): Element | null {
  return document.querySelector('[data-merge-badge]');
}

describe('合并', () => {
  test('指针停在目标卡中间：目标卡染绿，指针上方的圈走满写「松手并成页签」；松手后并成一张', async () => {
    const { runtime, left, right } = await renderTwoCards();
    const dropPoint = dragPointerInto(runtime, left, {
      target: right,
      fromEdge: 'left',
      depth: 0.5,
    });
    await expect.poll(() => mergeStateOf(right)).toBe('pending');
    expect(mergeBadge()?.getAttribute('data-merge-badge')).toBe('pending');
    await expectMergeReady(right);
    await expect.poll(() => mergeBadge()?.textContent).toBe('松手并成页签');
    // 提示跟着指针，在指针上方
    const badgeBox = mergeBadge()?.getBoundingClientRect();
    expect(badgeBox?.bottom).toBeLessThan(dropPoint.y);
    expect(previewRect()).toBeUndefined();
    expect(cardElement(right).getBoundingClientRect().left).toBe(screenLeftOfColumn(10));
    releasePointer(dropPoint);
    await expect.poll(() => activeCanvasOf(runtime).getState().cards).toHaveLength(1);
    const merged = cardStateOf(runtime, right);
    expect(merged.tabs).toHaveLength(2);
    await expect.poll(() => cardLocator(right).getByRole('tab').elements()).toHaveLength(2);
    expect(mergeBadge()).toBeNull();
  });

  test('没停够就松手：不合并，卡回原处', async () => {
    const { runtime, left, right } = await renderTwoCards();
    const dispatch = vi.spyOn(activeCanvasOf(runtime), 'dispatch');
    const dropPoint = dragPointerInto(runtime, left, {
      target: right,
      fromEdge: 'left',
      depth: 0.5,
    });
    await expect.poll(() => mergeStateOf(right)).toBe('pending');
    releasePointer(dropPoint);
    await expect.poll(() => isLifted(left)).toBe('false');
    expect(activeCanvasOf(runtime).getState().cards).toHaveLength(2);
    expect(cardRectOf(runtime, left)).toEqual(LEFT_CARD);
    expect(dispatch).not.toHaveBeenCalled();
  });

  test('从右边扫过一张卡：中间是合并，到了左边那道缝才变成插进去', async () => {
    const { runtime, right, mover } = await renderRowWithMover();
    const header = headerOf(mover);
    const middle = pointInCard(runtime, right, { fromEdge: 'right', depth: 0.5 });
    pressAndDrag(header, centerOf(header), middle);
    await expect.poll(() => mergeStateOf(right)).toBe('pending');
    expect(previewRect()).toBeUndefined();
    const seam = seamPoint(runtime, right, 'left');
    movePointer(seam);
    await expect.poll(() => previewRect()?.left).toBe(screenLeftOfColumn(6));
    expect(mergeStateOf(right)).toBeUndefined();
    releasePointer(seam);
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
    const leftBefore = Number.parseFloat(cardElement(right).style.left);
    pressAndDrag(handle, from, to);
    // 让开的卡带着过渡挪过去：看它要去的位置（style.left），不看动画走到哪了，机器忙时过渡走得慢
    await expect
      .poll(() => Number.parseFloat(cardElement(right).style.left))
      .toBe(leftBefore + (14 - RIGHT_CARD.col) * TEST_GRID.colPx);
    expect(getComputedStyle(cardElement(right)).transitionProperty).toContain('left');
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
