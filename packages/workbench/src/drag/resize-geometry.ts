import type { ResizeEdge, WorldRect } from '@openatelier/client-core';

// 缩放的纯几何：拖动中按世界坐标算，卡片的边跟着指针走（需求 0186）。

/** 一块矩形的四条边。 */
export interface EdgeBox {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** 一块矩形的大小。 */
interface BoxSize {
  readonly width: number;
  readonly height: number;
}

/**
 * 缩放一步：原来的四条边、拖的是哪条边或哪个角、指针在哪（跟 `origin` 同一个坐标系），不小于多大。
 * 无限画布上四个方向都伸得到，只有最小尺寸（需求 0186）。
 */
export interface ResizeStep {
  readonly origin: EdgeBox;
  readonly edge: ResizeEdge;
  readonly pointer: { readonly x: number; readonly y: number };
  readonly minimum: BoxSize;
}

function sizeOf(box: EdgeBox): BoxSize {
  return { width: box.right - box.left, height: box.bottom - box.top };
}

/** 四条边各自跟着指针走：只动被拖的那条，另一条对边不动；不越过对边减去最小尺寸。 */
function sideEdges({ origin, edge, pointer, minimum }: ResizeStep): EdgeBox {
  return {
    left: edge.includes('w') ? Math.min(pointer.x, origin.right - minimum.width) : origin.left,
    right: edge.includes('e') ? Math.max(pointer.x, origin.left + minimum.width) : origin.right,
    top: edge.includes('n') ? Math.min(pointer.y, origin.bottom - minimum.height) : origin.top,
    bottom: edge.includes('s') ? Math.max(pointer.y, origin.top + minimum.height) : origin.bottom,
  };
}

// 保持长宽比时只有一个自由度：把指针想要的大小投影到原来长宽比那条对角线上，不比最小尺寸小
function scaleAlongDiagonal(origin: BoxSize, wanted: BoxSize, minimum: BoxSize): number {
  const diagonal = origin.width * origin.width + origin.height * origin.height;
  const projected =
    (wanted.width * origin.width + wanted.height * origin.height) / Math.max(1, diagonal);
  const lowest = Math.max(minimum.width / origin.width, minimum.height / origin.height);
  return Math.max(projected, lowest);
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
function cornerEdges({ origin, edge, pointer, minimum }: ResizeStep): EdgeBox {
  const { isLeftDragged, isTopDragged, anchor } = draggedCornerOf(origin, edge);
  const wanted = {
    width: isLeftDragged ? anchor.x - pointer.x : pointer.x - anchor.x,
    height: isTopDragged ? anchor.y - pointer.y : pointer.y - anchor.y,
  };
  const original = sizeOf(origin);
  const scale = scaleAlongDiagonal(original, wanted, minimum);
  const size = { width: original.width * scale, height: original.height * scale };
  return {
    left: isLeftDragged ? anchor.x - size.width : anchor.x,
    right: isLeftDragged ? anchor.x : anchor.x + size.width,
    top: isTopDragged ? anchor.y - size.height : anchor.y,
    bottom: isTopDragged ? anchor.y : anchor.y + size.height,
  };
}

/**
 * 缩放一步的结果：拖四条边只沿那条边伸缩，拖四个角按原来的长宽比整体放大缩小；都不会缩得比 `minimum` 还小。
 */
export function resizedEdges(step: ResizeStep): EdgeBox {
  const isCornerDragged = step.edge.length > 1;
  return isCornerDragged ? cornerEdges(step) : sideEdges(step);
}

/** 矩形的四条边。 */
export function edgesOfRect(rect: WorldRect): EdgeBox {
  return { left: rect.x, top: rect.y, right: rect.x + rect.w, bottom: rect.y + rect.h };
}

/** 四条边换回矩形。 */
export function rectOfEdges(box: EdgeBox): WorldRect {
  const size = sizeOf(box);
  return { x: box.left, y: box.top, w: size.width, h: size.height };
}
