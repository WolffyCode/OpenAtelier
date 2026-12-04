import { GRID_ROWS } from '@openatelier/sdk';
import type { GridRect, ResizeEdge } from '@openatelier/client-core';
import type { PixelRect } from '../canvas/grid-geometry.ts';

// 缩放的纯几何：拖动中按像素算，所以卡片的边跟着指针走、不是一格一格跳。
// 单位由调用方定：占网格的卡传像素，悬浮的卡也传像素，只有能伸到的范围不一样。

/** 一块矩形的四条边。 */
export interface EdgeBox {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** 一块矩形的大小。 */
export interface BoxSize {
  readonly width: number;
  readonly height: number;
}

/** 缩放能到哪：四条边最远伸到 `bounds`，再小不小于 `minimum`。 */
export interface ResizeLimits {
  readonly bounds: EdgeBox;
  readonly minimum: BoxSize;
}

/** 缩放一步：原来的四条边、拖的是哪条边或哪个角、指针在哪（跟 `origin` 同一个坐标系）。 */
export interface ResizeStep {
  readonly origin: EdgeBox;
  readonly edge: ResizeEdge;
  readonly pointer: { readonly x: number; readonly y: number };
  readonly limits: ResizeLimits;
}

interface ScaleRange {
  /** 四个方向各能伸多远（从不动的那个角量起）。 */
  readonly room: BoxSize;
  readonly minimum: BoxSize;
}

function clampBetween(value: number, lower: number, upper: number): number {
  // 上限比下限还小时取下限：宁可停在最小尺寸，也不让卡片比最小尺寸还小
  return Math.max(lower, Math.min(upper, value));
}

function sizeOf(box: EdgeBox): BoxSize {
  return { width: box.right - box.left, height: box.bottom - box.top };
}

/** 四条边各自跟着指针走：只动被拖的那条，另一条对边不动。 */
function sideEdges({ origin, edge, pointer, limits }: ResizeStep): EdgeBox {
  const { bounds, minimum } = limits;
  return {
    left: edge.includes('w')
      ? clampBetween(pointer.x, bounds.left, origin.right - minimum.width)
      : origin.left,
    right: edge.includes('e')
      ? clampBetween(pointer.x, origin.left + minimum.width, bounds.right)
      : origin.right,
    top: edge.includes('n')
      ? clampBetween(pointer.y, bounds.top, origin.bottom - minimum.height)
      : origin.top,
    bottom: edge.includes('s')
      ? clampBetween(pointer.y, origin.top + minimum.height, bounds.bottom)
      : origin.bottom,
  };
}

// 保持长宽比时只有一个自由度：把指针想要的大小投影到原来长宽比那条对角线上
function scaleAlongDiagonal(origin: BoxSize, wanted: BoxSize, range: ScaleRange): number {
  const { room, minimum } = range;
  const diagonal = origin.width * origin.width + origin.height * origin.height;
  const projected =
    (wanted.width * origin.width + wanted.height * origin.height) / Math.max(1, diagonal);
  const lowest = Math.max(minimum.width / origin.width, minimum.height / origin.height);
  const highest = Math.min(room.width / origin.width, room.height / origin.height);
  return clampBetween(projected, lowest, Math.max(lowest, highest));
}

/** 被拖的角贴着哪两条边：这两条边跟着走，对面那个角不动。 */
interface DraggedCorner {
  readonly isLeftDragged: boolean;
  readonly isTopDragged: boolean;
  /** 不动的那个角。 */
  readonly anchor: { readonly x: number; readonly y: number };
}

function draggedCornerOf(origin: EdgeBox, edge: ResizeEdge): DraggedCorner {
  const isLeftDragged = edge.includes('w');
  const isTopDragged = edge.includes('n');
  return {
    isLeftDragged,
    isTopDragged,
    anchor: {
      x: isLeftDragged ? origin.right : origin.left,
      y: isTopDragged ? origin.bottom : origin.top,
    },
  };
}

/** 拖角：按原来的长宽比整体放大缩小，不动的是对面那个角。 */
function cornerEdges({ origin, edge, pointer, limits }: ResizeStep): EdgeBox {
  const { isLeftDragged, isTopDragged, anchor } = draggedCornerOf(origin, edge);
  const wanted = {
    width: isLeftDragged ? anchor.x - pointer.x : pointer.x - anchor.x,
    height: isTopDragged ? anchor.y - pointer.y : pointer.y - anchor.y,
  };
  const room = {
    width: isLeftDragged ? anchor.x - limits.bounds.left : limits.bounds.right - anchor.x,
    height: isTopDragged ? anchor.y - limits.bounds.top : limits.bounds.bottom - anchor.y,
  };
  const original = sizeOf(origin);
  const scale = scaleAlongDiagonal(original, wanted, { room, minimum: limits.minimum });
  const size = { width: original.width * scale, height: original.height * scale };
  return {
    left: isLeftDragged ? anchor.x - size.width : anchor.x,
    right: isLeftDragged ? anchor.x : anchor.x + size.width,
    top: isTopDragged ? anchor.y - size.height : anchor.y,
    bottom: isTopDragged ? anchor.y : anchor.y + size.height,
  };
}

/**
 * 缩放一步的结果：拖四条边只沿那条边伸缩，拖四个角按原来的长宽比整体放大缩小。
 * 两种都停在 `bounds`（邻居、画布边）上，也不会缩得比 `minimum` 还小。
 */
export function resizedEdges(step: ResizeStep): EdgeBox {
  const isCornerDragged = step.edge.length > 1;
  return isCornerDragged ? cornerEdges(step) : sideEdges(step);
}

/** 像素矩形的四条边。 */
export function edgesOfPixels(pixels: PixelRect): EdgeBox {
  return {
    left: pixels.left,
    top: pixels.top,
    right: pixels.left + pixels.width,
    bottom: pixels.top + pixels.height,
  };
}

/** 四条边换回像素矩形。 */
export function pixelsOfEdges(box: EdgeBox): PixelRect {
  return { left: box.left, top: box.top, ...sizeOf(box) };
}

/** 一条轴上的一段：从 `start` 起 `span` 格。 */
interface GridSpan {
  readonly start: number;
  readonly span: number;
}

function rowsOf(rect: GridRect): GridSpan {
  return { start: rect.row, span: rect.h };
}

function colsOf(rect: GridRect): GridSpan {
  return { start: rect.col, span: rect.w };
}

// 两段有没有重叠（只碰到端点不算）：横着看行、竖着看列，判断邻居挡不挡路
function spansOverlap(first: GridSpan, second: GridSpan): boolean {
  return first.start < second.start + second.span && second.start < first.start + first.span;
}

/** {@link roomAround} 的输入。 */
interface RoomSearch {
  readonly rect: GridRect;
  /** 同一层里除这张卡以外的卡。 */
  readonly others: readonly GridRect[];
  /** 右边最远到哪条竖线。 */
  readonly rightLimit: number;
}

/**
 * 一张占网格的卡四个方向各能伸到哪：横着停在同几行里最近的邻居、画布左边或 `rightLimit`，
 * 竖着停在同几列里最近的邻居或画布上下边。
 *
 * @returns 把这张卡围起来的那一块（含它自己占的格子）。
 */
export function roomAround({ rect, others, rightLimit }: RoomSearch): GridRect {
  const rowNeighbors = others.filter((other) => spansOverlap(rowsOf(rect), rowsOf(other)));
  const colNeighbors = others.filter((other) => spansOverlap(colsOf(rect), colsOf(other)));
  const rights = rowNeighbors
    .filter((other) => other.col >= rect.col + rect.w)
    .map((other) => other.col);
  const lefts = rowNeighbors
    .filter((other) => other.col + other.w <= rect.col)
    .map((other) => other.col + other.w);
  const bottoms = colNeighbors
    .filter((other) => other.row >= rect.row + rect.h)
    .map((other) => other.row);
  const tops = colNeighbors
    .filter((other) => other.row + other.h <= rect.row)
    .map((other) => other.row + other.h);
  const col = Math.max(0, ...lefts);
  const row = Math.max(0, ...tops);
  return {
    col,
    row,
    w: Math.min(rightLimit, ...rights) - col,
    h: Math.min(GRID_ROWS, ...bottoms) - row,
  };
}
