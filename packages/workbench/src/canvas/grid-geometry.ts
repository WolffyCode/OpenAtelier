import {
  VISIBLE_COLS,
  type FloatBox,
  type GridCell,
  type GridRect,
} from '@openatelier/client-core';
import { GRID_ROWS } from '@openatelier/sdk';

const HALF = 2;
const WHOLE = 1;

/**
 * 卡片之间的间距（像素）。取 openidea 岛里内容离岛边的距离 `--tree-inset`：它岛与岛之间只隔 6 像素，
 * 可那是几块大面板；画布上的卡片小而多，隔得太近分不清是几张。
 */
export const CARD_GAP = 12;

/** 画布四周留的边（像素）：半个间距，卡片贴边时跟相邻两卡的间距一样。 */
export const GRID_PAD = CARD_GAP / HALF;

/** 网格的像素尺寸：一列多宽、一行多高。格子按整个画布区算，所以换状态都不会让卡片变大变小。 */
export interface GridMetrics {
  readonly colPx: number;
  readonly rowPx: number;
}

/** 像素矩形。 */
export interface PixelRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** 画布区的像素大小；悬浮卡的比例按它换算。 */
export interface AreaSize {
  readonly width: number;
  readonly height: number;
}

/** 按画布区的像素大小算网格：一屏 32 列、16 行。 */
export function measureGrid(areaWidth: number, areaHeight: number): GridMetrics {
  return {
    colPx: Math.max(1, (areaWidth - GRID_PAD * HALF) / VISIBLE_COLS),
    rowPx: Math.max(1, (areaHeight - GRID_PAD * HALF) / GRID_ROWS),
  };
}

/** 网格矩形在它所在那一层（滚动画布或画布区）里的像素位置，已经扣掉了间距。 */
export function rectToPixels(rect: GridRect, metrics: GridMetrics): PixelRect {
  return {
    left: GRID_PAD + rect.col * metrics.colPx + CARD_GAP / HALF,
    top: GRID_PAD + rect.row * metrics.rowPx + CARD_GAP / HALF,
    width: rect.w * metrics.colPx - CARD_GAP,
    height: rect.h * metrics.rowPx - CARD_GAP,
  };
}

/**
 * 网格矩形占的整格（含四周半个缝）在它那一层里的像素框：挨着的两张卡的整格正好接上，
 * 拖动时指针落在缝里也算碰到了卡。{@link rectToPixels} 是扣掉缝之后卡片本身的框。
 */
export function cellBoxOf(rect: GridRect, metrics: GridMetrics): PixelRect {
  return {
    left: GRID_PAD + rect.col * metrics.colPx,
    top: GRID_PAD + rect.row * metrics.rowPx,
    width: rect.w * metrics.colPx,
    height: rect.h * metrics.rowPx,
  };
}

/** 区域里的一个像素点落在哪一格（列不小于 0，行夹在画布里）。 */
export function cellAtPoint(x: number, y: number, metrics: GridMetrics): GridCell {
  return {
    col: Math.max(0, Math.floor((x - GRID_PAD) / metrics.colPx)),
    row: Math.min(Math.max(0, Math.floor((y - GRID_PAD) / metrics.rowPx)), GRID_ROWS - 1),
  };
}

/** 卡片左上角在某个像素位置时，它最接近的网格位置。 */
export function cellNearestToCardCorner(left: number, top: number, metrics: GridMetrics): GridCell {
  return {
    col: Math.round((left - GRID_PAD - CARD_GAP / HALF) / metrics.colPx),
    row: Math.round((top - GRID_PAD - CARD_GAP / HALF) / metrics.rowPx),
  };
}

/** 一块像素矩形吸到最近的网格位置：四条边各吸到最近的网格线。{@link rectToPixels} 的反函数。 */
export function rectNearPixels(pixels: PixelRect, metrics: GridMetrics): GridRect {
  const corner = cellNearestToCardCorner(pixels.left, pixels.top, metrics);
  return {
    col: corner.col,
    row: corner.row,
    w: Math.round((pixels.width + CARD_GAP) / metrics.colPx),
    h: Math.round((pixels.height + CARD_GAP) / metrics.rowPx),
  };
}

/** 区域里的一个像素点离哪条网格线最近：缩放松手时被拖的边或角吸到这里。 */
export function gridLineNearPoint(x: number, y: number, metrics: GridMetrics): GridCell {
  return {
    col: Math.round((x - GRID_PAD) / metrics.colPx),
    row: Math.round((y - GRID_PAD) / metrics.rowPx),
  };
}

/** 滚动位置（像素）对应的第一列。 */
export function columnAtScroll(scrollLeft: number, metrics: GridMetrics): number {
  return Math.max(0, Math.round(scrollLeft / metrics.colPx));
}

/** 两块像素矩形是不是一模一样：悬浮的卡按像素算，用它判断「其实没动过」。 */
export function isSamePixelRect(first: PixelRect, second: PixelRect): boolean {
  return (
    first.left === second.left &&
    first.top === second.top &&
    first.width === second.width &&
    first.height === second.height
  );
}

/** 悬浮卡的比例换成画布区里的像素。 */
export function pixelsOfBox(box: FloatBox, area: AreaSize): PixelRect {
  return {
    left: box.left * area.width,
    top: box.top * area.height,
    width: box.width * area.width,
    height: box.height * area.height,
  };
}

/** 画布区里的像素换成悬浮卡的比例；夹在画布区里，保证四个数都落在 0～1。 */
export function boxOfPixels(pixels: PixelRect, area: AreaSize): FloatBox {
  const areaWidth = Math.max(1, area.width);
  const areaHeight = Math.max(1, area.height);
  const width = Math.min(WHOLE, pixels.width / areaWidth);
  const height = Math.min(WHOLE, pixels.height / areaHeight);
  return {
    left: Math.min(Math.max(0, pixels.left / areaWidth), WHOLE - width),
    top: Math.min(Math.max(0, pixels.top / areaHeight), WHOLE - height),
    width,
    height,
  };
}
