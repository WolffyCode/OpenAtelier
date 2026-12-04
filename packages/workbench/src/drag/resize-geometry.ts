import type { ResizeEdge } from '@openatelier/client-core';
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
