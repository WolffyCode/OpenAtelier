import { GRID_ROWS } from '@openatelier/sdk';

/** 一屏的列数：列宽按整个画布区的宽度算，所以固定、取消固定都不会让卡片变大变小。 */
export const VISIBLE_COLS = 32;

/** 固定区右边至少给滚动画布留的列数。 */
export const MIN_SCROLL_COLS = 8;

/** 固定区最多占的列数。 */
export const PIN_MAX_COLS = VISIBLE_COLS - MIN_SCROLL_COLS;

/** 吸附、拖出页签、取消固定时，在落点附近找空位的半径（格）。 */
export const NEAR_RADIUS = 2;

/** 网格上的一块矩形。固定的卡按固定区算（固定区左边是第 0 列），其余按滚动画布算。 */
export interface GridRect {
  readonly col: number;
  readonly row: number;
  readonly w: number;
  readonly h: number;
}

/** 网格上的一格。 */
export interface GridCell {
  readonly col: number;
  readonly row: number;
}

/** 滚动画布当前看到的那一屏：从第 `firstCol` 列起，共 `colCount` 列（一屏减去固定区）。 */
export interface ScrollView {
  readonly firstCol: number;
  readonly colCount: number;
}

/** 缩放时被拖的那条边或那个角。 */
export type ResizeEdge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

/** 两块矩形有没有重叠（只碰到边不算）。 */
export function rectsOverlap(first: GridRect, second: GridRect): boolean {
  const isApartHorizontally =
    first.col + first.w <= second.col || second.col + second.w <= first.col;
  const isApartVertically = first.row + first.h <= second.row || second.row + second.h <= first.row;
  return !isApartHorizontally && !isApartVertically;
}

/** 矩形在不在画布里：不越过上下边和左边，右边无限延伸。 */
export function isInsideCanvas(rect: GridRect): boolean {
  return rect.col >= 0 && rect.row >= 0 && rect.row + rect.h <= GRID_ROWS;
}

/** 矩形在画布里，并且不跟 `others` 里的任何一块重叠。 */
export function isFree(rect: GridRect, others: readonly GridRect[]): boolean {
  return isInsideCanvas(rect) && others.every((other) => !rectsOverlap(rect, other));
}

/** 一组矩形最右边那一列的下一列；没有矩形时是 0。 */
export function rightEdgeOf(rects: readonly GridRect[]): number {
  return rects.reduce((rightEdge, rect) => Math.max(rightEdge, rect.col + rect.w), 0);
}
