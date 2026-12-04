import { GRID_ROWS, MIN_CARD_SIZE, type GridSize } from '@openatelier/sdk';
import {
  VISIBLE_COLS,
  clampBetween,
  isFree,
  rectsOverlap,
  rightEdgeOf,
  type GridCell,
  type GridRect,
  type ResizeEdge,
  type ScrollView,
} from './grid.ts';

// 界面稿 findPlacement 的规则：空位比想要的大小一半还小就不算够大，宁可接到最右边去
const ENOUGH_SPACE_RATIO = 0.5;

/** 一块矩形四条边所在的网格线。 */
interface GridEdges {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

/** 新卡找位置要用的：想要的大小、滚动画布里已有的卡、当前这一屏。 */
interface PlacementContext {
  /** 这种卡想要的大小（卡片类型的 `defaultSize`，已保证不小于最小尺寸、不高于画布）。 */
  readonly preferred: GridSize;
  /** 滚动画布里已有的卡，不含固定的。 */
  readonly others: readonly GridRect[];
  readonly view: ScrollView;
}

interface ResizeOptions {
  readonly original: GridRect;
  readonly edge: ResizeEdge;
  /**
   * 被拖的边或角想去的网格线交点：`col` 是第几列左边那条竖线，`row` 是第几行上边那条横线。
   * 只取被拖方向的那一维，比如拖 `e` 边只看 `col`。
   */
  readonly target: GridCell;
  /** 同一层（跟这张卡状态相同）里除它以外的卡。 */
  readonly others: readonly GridRect[];
  /** 右边最远到哪条竖线：固定的卡是画布区右边，普通卡所在的画布向右无限延伸，给 `Infinity`。 */
  readonly rightLimit: number;
}

interface ResizeRequest {
  readonly desired: GridEdges;
  readonly edge: ResizeEdge;
  readonly others: readonly GridRect[];
  readonly rightLimit: number;
}

/** 判断第 `col` 列从 `row` 行起往下 `h` 行是不是都空着。 */
type ColumnSpanCheck = (col: number, row: number, h: number) => boolean;

interface CornerSearch {
  readonly preferred: GridSize;
  readonly minimum: GridSize;
  /** 右边最远到哪条竖线（屏幕右边界，或者不限）。 */
  readonly rightLimit: number;
  readonly isColumnSpanFree: ColumnSpanCheck;
}

function rowsOverlap(first: GridRect, second: GridRect): boolean {
  return first.row < second.row + second.h && second.row < first.row + first.h;
}

function colsOverlap(first: GridRect, second: GridRect): boolean {
  return first.col < second.col + second.w && second.col < first.col + first.w;
}

function areaOf(size: GridSize): number {
  return size.w * size.h;
}

/** 两块里面积更大的那块；一样大时留下先找到的 `kept`。 */
function largerRect(kept: GridRect | undefined, candidate: GridRect): GridRect {
  if (kept === undefined || areaOf(candidate) > areaOf(kept)) {
    return candidate;
  }
  return kept;
}

/** 左上角定在 `corner`，不超过想要的大小、不小于 `minimum` 时，能放下的面积最大的一块。 */
function largestRectFrom(corner: GridCell, search: CornerSearch): GridRect | undefined {
  const { preferred, minimum, rightLimit, isColumnSpanFree } = search;
  const widthLimit = Math.min(preferred.w, rightLimit - corner.col);
  let best: GridRect | undefined;
  for (let h = Math.min(preferred.h, GRID_ROWS - corner.row); h >= minimum.h; h--) {
    let w = 0;
    while (w < widthLimit && isColumnSpanFree(corner.col + w, corner.row, h)) {
      w++;
    }
    if (w >= minimum.w) {
      best = largerRect(best, { col: corner.col, row: corner.row, w, h });
    }
  }
  return best;
}

/** 当前这一屏每一列从顶上往下数已被占几格的前缀和：判断一段竖条空不空只要一次减法。 */
function columnSpanCheckFor(view: ScrollView, others: readonly GridRect[]): ColumnSpanCheck {
  const takenCountsByColumn = Array.from({ length: view.colCount }, (_, offset) => {
    const col = view.firstCol + offset;
    let takenSoFar = 0;
    const takenCounts = [takenSoFar];
    for (let row = 0; row < GRID_ROWS; row++) {
      const cell = { col, row, w: 1, h: 1 };
      takenSoFar += Number(others.some((other) => rectsOverlap(cell, other)));
      takenCounts.push(takenSoFar);
    }
    return takenCounts;
  });
  return (col, row, h) => {
    const takenCounts = takenCountsByColumn[col - view.firstCol];
    const takenAboveTop = takenCounts?.[row];
    const takenAboveBottom = takenCounts?.[row + h];
    // 这一屏以外的列、画布以外的行当作被占：宁可找不到空位，也不能放出重叠的卡
    if (takenAboveTop === undefined || takenAboveBottom === undefined) {
      return false;
    }
    return takenAboveBottom === takenAboveTop;
  };
}

/** 当前这一屏里够大的空位中面积最大的一块；一样大的取最靠左、再最靠上的。 */
function findSpaceInView({ preferred, others, view }: PlacementContext): GridRect | undefined {
  const minimum = {
    w: Math.max(MIN_CARD_SIZE.w, Math.ceil(preferred.w * ENOUGH_SPACE_RATIO)),
    h: Math.max(MIN_CARD_SIZE.h, Math.ceil(preferred.h * ENOUGH_SPACE_RATIO)),
  };
  const viewEnd = view.firstCol + view.colCount;
  const search = {
    preferred,
    minimum,
    rightLimit: viewEnd,
    isColumnSpanFree: columnSpanCheckFor(view, others),
  };
  let best: GridRect | undefined;
  for (let col = view.firstCol; col + minimum.w <= viewEnd; col++) {
    for (let row = 0; row + minimum.h <= GRID_ROWS; row++) {
      const candidate = largestRectFrom({ col, row }, search);
      if (candidate !== undefined) {
        best = largerRect(best, candidate);
      }
    }
  }
  return best;
}

/**
 * 滚动画布的总列数：比最右边那张卡、比当前这一屏的右边，都再多出一屏（`VISIBLE_COLS`），滚到哪就长到哪。
 *
 * @param scrollRects 滚动画布里的卡，不含固定的。
 * @param view 当前这一屏。
 */
export function scrollCanvasColumnCount(
  scrollRects: readonly GridRect[],
  view: ScrollView,
): number {
  const viewEnd = view.firstCol + view.colCount;
  return Math.max(rightEdgeOf(scrollRects), viewEnd) + VISIBLE_COLS;
}

/** {@link nearestFreeRect} 的输入。 */
export interface FreeRectSearch {
  /** 按指针吸附到的落点。 */
  readonly desired: GridRect;
  /** 同一层别的卡。 */
  readonly others: readonly GridRect[];
  /** 最多往四周挪几格。 */
  readonly reach: number;
  /** 卡的右边最远到第几条竖线：固定的卡不出画布区右边；普通卡所在的画布向右无限延伸。 */
  readonly rightLimit: number;
}

// 先比离得多远，一样远时先不换行，再先挪得少的那一维；最后的两项只为了次序固定
function byDistance(first: GridCell, second: GridCell): number {
  return (
    first.col * first.col +
      first.row * first.row -
      (second.col * second.col + second.row * second.row) ||
    Math.abs(first.row) - Math.abs(second.row) ||
    first.row - second.row ||
    first.col - second.col
  );
}

/**
 * 拖到空白处时，落点压到了别的卡：在落点四周 `reach` 格以内找离它最近的、放得下的位置，谁都不挤。
 * 落点本身放得下就是它。
 *
 * @returns 放得下的位置；四周都放不下时返回 `undefined`
 */
export function nearestFreeRect(search: FreeRectSearch): GridRect | undefined {
  const { desired, others, reach, rightLimit } = search;
  const steps = Array.from({ length: reach + reach + 1 }, (_, index) => index - reach);
  const offsets = steps.flatMap((col) => steps.map((row) => ({ col, row }))).toSorted(byDistance);
  return offsets
    .map((offset) => ({ ...desired, col: desired.col + offset.col, row: desired.row + offset.row }))
    .find((rect) => rect.col + rect.w <= rightLimit && isFree(rect, others));
}

/**
 * 新卡片（右键新建、跳转时新开）在滚动画布里的位置，按这个顺序找：
 * ① 给了 `at`：盖住这一格，在当前这一屏里放下能放下的最大一块（不超过想要的大小、不小于最小尺寸）；
 * ② 在当前这一屏里找够大的空位（宽或高小于想要的一半就不算够大），取面积最大的；
 * ③ 还找不到，按想要的大小接在最右边那张卡后面，顶着第 0 行。
 *
 * 永远返回一个位置，且不跟 `others` 重叠。
 */
export function placeNewCard(context: PlacementContext): GridRect {
  const { preferred, others } = context;
  const spaceInView = findSpaceInView(context);
  if (spaceInView !== undefined) {
    return spaceInView;
  }
  return { col: rightEdgeOf(others), row: 0, w: preferred.w, h: Math.min(preferred.h, GRID_ROWS) };
}

function desiredEdgesFor({ original, edge, target }: ResizeOptions): GridEdges {
  return {
    left: edge.includes('w') ? target.col : original.col,
    right: edge.includes('e') ? target.col : original.col + original.w,
    top: edge.includes('n') ? target.row : original.row,
    bottom: edge.includes('s') ? target.row : original.row + original.h,
  };
}

/** 只动左右两条边：伸到同几行里最近的邻居或 `rightLimit`、画布左边就停，缩到最小宽度就停。 */
function clampHorizontal(rect: GridRect, request: ResizeRequest): GridRect {
  const { desired, edge, others, rightLimit } = request;
  const rowNeighbors = others.filter((other) => rowsOverlap(rect, other));
  let left = rect.col;
  let right = rect.col + rect.w;
  if (edge.includes('e')) {
    const rightStops = rowNeighbors.filter((other) => other.col >= right).map((other) => other.col);
    right = clampBetween(
      desired.right,
      left + MIN_CARD_SIZE.w,
      Math.min(rightLimit, ...rightStops),
    );
  }
  if (edge.includes('w')) {
    const leftStops = rowNeighbors
      .filter((other) => other.col + other.w <= left)
      .map((other) => other.col + other.w);
    left = clampBetween(desired.left, Math.max(0, ...leftStops), right - MIN_CARD_SIZE.w);
  }
  return { col: left, row: rect.row, w: right - left, h: rect.h };
}

/** 只动上下两条边：伸到同几列里最近的邻居或画布上下边就停，缩到最小高度就停。 */
function clampVertical(rect: GridRect, request: ResizeRequest): GridRect {
  const { desired, edge, others } = request;
  const colNeighbors = others.filter((other) => colsOverlap(rect, other));
  let top = rect.row;
  let bottom = rect.row + rect.h;
  if (edge.includes('s')) {
    const bottomStops = colNeighbors
      .filter((other) => other.row >= bottom)
      .map((other) => other.row);
    bottom = clampBetween(
      desired.bottom,
      top + MIN_CARD_SIZE.h,
      Math.min(GRID_ROWS, ...bottomStops),
    );
  }
  if (edge.includes('n')) {
    const topStops = colNeighbors
      .filter((other) => other.row + other.h <= top)
      .map((other) => other.row + other.h);
    top = clampBetween(desired.top, Math.max(0, ...topStops), bottom - MIN_CARD_SIZE.h);
  }
  return { col: rect.col, row: top, w: rect.w, h: bottom - top };
}

function deviationFrom(desired: GridEdges, rect: GridRect): number {
  const leftGap = Math.abs(rect.col - desired.left);
  const rightGap = Math.abs(rect.col + rect.w - desired.right);
  const topGap = Math.abs(rect.row - desired.top);
  const bottomGap = Math.abs(rect.row + rect.h - desired.bottom);
  return leftGap + rightGap + topGap + bottomGap;
}

/**
 * 缩放的夹紧：只沿被拖的边伸缩，伸到邻居、画布边或 `rightLimit` 就停，缩到最小尺寸就停，从不动别的卡。
 * `original` 要本来就不跟 `others` 重叠、不小于最小尺寸，结果才保证同样如此。
 *
 * @returns 夹紧后的位置和大小。想知道是不是被邻居挡住，用 `others: []` 再算一次比较。
 */
export function clampResize(options: ResizeOptions): GridRect {
  const { original, edge, others, rightLimit } = options;
  const desired = desiredEdgesFor(options);
  const request = { desired, edge, others, rightLimit };
  // 拖角时先横后竖、先竖后横可能停在不同地方（先伸出去的方向会挡住另一个方向），取离想要的更近的那个
  const horizontalFirst = clampVertical(clampHorizontal(original, request), request);
  const verticalFirst = clampHorizontal(clampVertical(original, request), request);
  if (deviationFrom(desired, verticalFirst) < deviationFrom(desired, horizontalFirst)) {
    return verticalFirst;
  }
  return horizontalFirst;
}
