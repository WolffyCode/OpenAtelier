import { VISIBLE_COLS, type GridCell, type GridRect } from '@openatelier/client-core';
import { GRID_ROWS } from '@openatelier/sdk';

const HALF = 2;

/** 卡片之间的间距（像素）。 */
export const CARD_GAP = 8;

/** 画布四周留的边（像素）：半个间距，卡片贴边时跟相邻两卡的间距一样。 */
export const GRID_PAD = CARD_GAP / HALF;

/** 网格的像素尺寸：一列多宽、一行多高。格子按整个画布区算，所以固定、取消固定都不会让卡片变大变小。 */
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

/** 按画布区的像素大小算网格：一屏 32 列、16 行。 */
export function measureGrid(areaWidth: number, areaHeight: number): GridMetrics {
  return {
    colPx: Math.max(1, (areaWidth - GRID_PAD * HALF) / VISIBLE_COLS),
    rowPx: Math.max(1, (areaHeight - GRID_PAD * HALF) / GRID_ROWS),
  };
}

/** 网格矩形在它所在区域（滚动画布或固定区）里的像素位置，已经扣掉了间距。 */
export function rectToPixels(rect: GridRect, metrics: GridMetrics): PixelRect {
  return {
    left: GRID_PAD + rect.col * metrics.colPx + CARD_GAP / HALF,
    top: GRID_PAD + rect.row * metrics.rowPx + CARD_GAP / HALF,
    width: rect.w * metrics.colPx - CARD_GAP,
    height: rect.h * metrics.rowPx - CARD_GAP,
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

/** 区域里的一个像素点离哪条网格线最近：缩放时被拖的边或角吸到这里。 */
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
