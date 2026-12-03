import { GRID_ROWS, MIN_CARD_SIZE, type GridSize } from '@openatelier/sdk';
import {
  NEAR_RADIUS,
  PIN_MAX_COLS,
  VISIBLE_COLS,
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

interface NewCardOptions extends PlacementContext {
  /** 右键点的那一格；不是右键新建（比如跳转时新开）就不给。 */
  readonly at?: GridCell | undefined;
}

interface SnapOptions {
  /** 按指针算出的落点（左上角）加卡片原来的大小；可以越出画布，会先夹回画布里。 */
  readonly desired: GridRect;
  /** 滚动画布里除这张卡以外的卡。 */
  readonly others: readonly GridRect[];
}

interface ResizeOptions {
  readonly original: GridRect;
  readonly edge: ResizeEdge;
  /**
   * 被拖的边或角想去的网格线交点：`col` 是第几列左边那条竖线，`row` 是第几行上边那条横线。
   * 只取被拖方向的那一维，比如拖 `e` 边只看 `col`。
   */
  readonly target: GridCell;
  /** 同一边（固定区或滚动画布）里除这张卡以外的卡。 */
  readonly others: readonly GridRect[];
  /** 右边最远到哪条竖线：固定的卡是 `PIN_MAX_COLS`，滚动的卡是 `Infinity`。 */
  readonly rightLimit: number;
}

interface ResizeRequest {
  readonly desired: GridEdges;
  readonly edge: ResizeEdge;
  readonly others: readonly GridRect[];
  readonly rightLimit: number;
}

interface DetachedTabOptions {
  /** 指针落点换算成的格子；可以越出画布，会先夹回画布里。 */
  readonly cell: GridCell;
  /** 页签那种卡想要的大小。 */
  readonly preferred: GridSize;
  /** 滚动画布里已有的卡，不含固定的。 */
  readonly others: readonly GridRect[];
}

interface PinOptions {
  /** 要固定的卡此刻的位置和大小（滚动画布坐标，只用到行、宽、高）。 */
  readonly rect: GridRect;
  /** 已经固定的卡（固定区坐标）。 */
  readonly pinnedOthers: readonly GridRect[];
}

interface UnpinOptions {
  /** 要取消固定的卡此刻的位置（固定区坐标）。 */
  readonly rect: GridRect;
  /** 拿掉这张卡之后固定区的宽度（列）。 */
  readonly zoneColsAfter: number;
  /** 取消固定之后的那一屏：固定区已经变窄、滚动位置已经按 `scrollShiftForZoneChange` 挪过。 */
  readonly view: ScrollView;
  /** 滚动画布里已有的卡，不含这张卡和其他固定的卡。 */
  readonly scrollOthers: readonly GridRect[];
}

interface ZoneChangeOptions {
  readonly zoneColsBefore: number;
  readonly zoneColsAfter: number;
}

/** 判断第 `col` 列从 `row` 行起往下 `h` 行是不是都空着。 */
type ColumnSpanCheck = (col: number, row: number, h: number) => boolean;

interface CornerSearch {
  readonly preferred: GridSize;
  readonly minimum: GridSize;
  /** 右边最远到哪条竖线。 */
  readonly rightLimit: number;
  readonly isColumnSpanFree: ColumnSpanCheck;
}

interface CoveringSearch {
  readonly cell: GridCell;
  readonly fromCol: number;
  readonly toCol: number;
  readonly others: readonly GridRect[];
}

interface CoveringRect {
  readonly rect: GridRect;
  /** 左上角离右键那一格走几步。 */
  readonly distance: number;
}

function clampBetween(value: number, lower: number, upper: number): number {
  // 上限比下限还小时取下限：缩放时宁可停在最小尺寸，也不让卡片变得比最小尺寸还小
  return Math.max(lower, Math.min(upper, value));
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

function stepsOf(offset: GridCell): number {
  return Math.abs(offset.col) + Math.abs(offset.row);
}

function ringOf(offset: GridCell): number {
  return Math.max(Math.abs(offset.col), Math.abs(offset.row));
}

function offsetsWithinNearRadius(): GridCell[] {
  const offsets: GridCell[] = [];
  for (let colShift = -NEAR_RADIUS; colShift <= NEAR_RADIUS; colShift++) {
    for (let rowShift = -NEAR_RADIUS; rowShift <= NEAR_RADIUS; rowShift++) {
      offsets.push({ col: colShift, row: rowShift });
    }
  }
  return offsets;
}

// 两种远近都照界面稿：吸附按走几步算（nearestFree），拖出页签一圈一圈往外找（updateTabDrag）。
// 排序是稳定的，一样远的保持先列后行的顺序，跟界面稿逐格扫描时谁先找到谁赢一致。
const NEAR_OFFSETS_BY_STEPS = offsetsWithinNearRadius()
  .filter((offset) => stepsOf(offset) > 0)
  .toSorted((first, second) => stepsOf(first) - stepsOf(second));
const NEAR_OFFSETS_BY_RING = offsetsWithinNearRadius().toSorted(
  (first, second) => ringOf(first) - ringOf(second),
);

function shiftedBy(rect: GridRect, offset: GridCell): GridRect {
  return { col: rect.col + offset.col, row: rect.row + offset.row, w: rect.w, h: rect.h };
}

/** `rect` 被占时，2 格以内走的步数最少的空位；一个都没有返回 `undefined`。 */
function nearestFree(rect: GridRect, others: readonly GridRect[]): GridRect | undefined {
  return NEAR_OFFSETS_BY_STEPS.map((offset) => shiftedBy(rect, offset)).find((moved) =>
    isFree(moved, others),
  );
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

/** 大小正好是 `size`、盖住右键那一格、不越出 `fromCol..toCol` 的空位里，左上角离那一格最近的一块。 */
function closestCoveringRect(size: GridSize, search: CoveringSearch): CoveringRect | undefined {
  const { cell, fromCol, toCol, others } = search;
  const lastRow = Math.min(cell.row, GRID_ROWS - size.h);
  const lastCol = Math.min(cell.col, toCol - size.w);
  let closest: CoveringRect | undefined;
  for (let row = Math.max(0, cell.row - size.h + 1); row <= lastRow; row++) {
    for (let col = Math.max(fromCol, cell.col - size.w + 1); col <= lastCol; col++) {
      const rect = { col, row, w: size.w, h: size.h };
      const distance = cell.col - col + (cell.row - row);
      const isCloser = closest === undefined || distance < closest.distance;
      if (isCloser && isFree(rect, others)) {
        closest = { rect, distance };
      }
    }
  }
  return closest;
}

/**
 * 盖住右键那一格、在当前这一屏里放得下的最大一块，不超过想要的大小、不小于最小尺寸。
 * 一样大时左上角离那一格越近越好：点哪儿就从哪儿往右下长。
 */
function freeRectAround(cell: GridCell, context: PlacementContext): GridRect | undefined {
  const { preferred, others, view } = context;
  // 右键点的那一格可能只露出一半、不算在看得到的列里，范围放宽到把它包进来
  const search = {
    cell,
    others,
    fromCol: Math.min(view.firstCol, cell.col),
    toCol: Math.max(view.firstCol + view.colCount, cell.col + 1),
  };
  let best: CoveringRect | undefined;
  for (let h = Math.min(preferred.h, GRID_ROWS); h >= MIN_CARD_SIZE.h; h--) {
    for (let w = preferred.w; w >= MIN_CARD_SIZE.w; w--) {
      const bestArea = best === undefined ? 0 : areaOf(best.rect);
      const candidate = w * h < bestArea ? undefined : closestCoveringRect({ w, h }, search);
      const isBetter =
        candidate !== undefined &&
        (best === undefined || w * h > bestArea || candidate.distance < best.distance);
      if (isBetter) {
        best = candidate;
      }
    }
  }
  return best?.rect;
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

/**
 * 新卡片（右键新建、跳转时新开）在滚动画布里的位置，按这个顺序找：
 * ① 给了 `at`：盖住这一格，在当前这一屏里放下能放下的最大一块（不超过想要的大小、不小于最小尺寸）；
 * ② 在当前这一屏里找够大的空位（宽或高小于想要的一半就不算够大），取面积最大的；
 * ③ 还找不到，按想要的大小接在最右边那张卡后面，顶着第 0 行。
 *
 * 永远返回一个位置，且不跟 `others` 重叠。
 */
export function placeNewCard(options: NewCardOptions): GridRect {
  const { preferred, at, others, view } = options;
  const context = { preferred, others, view };
  const aroundClick = at === undefined ? undefined : freeRectAround(at, context);
  if (aroundClick !== undefined) {
    return aroundClick;
  }
  const spaceInView = findSpaceInView(context);
  if (spaceInView !== undefined) {
    return spaceInView;
  }
  return { col: rightEdgeOf(others), row: 0, w: preferred.w, h: Math.min(preferred.h, GRID_ROWS) };
}

/**
 * 拖动卡片松手时的落点：先把 `desired` 夹回画布里（不越过左边和上下边）；不跟别的卡重叠就用它，
 * 重叠就吸附到 2 格以内（`NEAR_RADIUS`）走的步数最少的空位。
 *
 * @returns 落点；附近都没有空位时返回 `undefined`，卡回原处。
 */
export function snapMovedCard({ desired, others }: SnapOptions): GridRect | undefined {
  const dropRect = {
    col: Math.max(0, desired.col),
    row: clampBetween(desired.row, 0, GRID_ROWS - desired.h),
    w: desired.w,
    h: desired.h,
  };
  if (isFree(dropRect, others)) {
    return dropRect;
  }
  return nearestFree(dropRect, others);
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

/**
 * 页签拖出来、放在画布空白处时新卡的位置：先把 `cell` 夹回画布里，在这一格放下能放下的最大一块
 * （不超过想要的大小、不小于最小尺寸）；放不下就在 2 格以内（`NEAR_RADIUS`）由近到远一圈一圈找，
 * 用第一个放得下的格子。
 *
 * @returns 新卡的位置；附近都放不下时返回 `undefined`，页签回原处。
 */
export function detachedTabRect({
  cell,
  preferred,
  others,
}: DetachedTabOptions): GridRect | undefined {
  const origin = {
    col: Math.max(0, cell.col),
    row: clampBetween(cell.row, 0, GRID_ROWS - MIN_CARD_SIZE.h),
  };
  const search = {
    preferred,
    minimum: MIN_CARD_SIZE,
    rightLimit: Infinity,
    isColumnSpanFree: (col: number, row: number, h: number) =>
      isFree({ col, row, w: 1, h }, others),
  };
  for (const offset of NEAR_OFFSETS_BY_RING) {
    const corner = { col: origin.col + offset.col, row: origin.row + offset.row };
    const rect = largestRectFrom(corner, search);
    if (rect !== undefined) {
      return rect;
    }
  }
  return undefined;
}

/**
 * 固定时在固定区里的位置：保持原来的行和高度，从固定区最左边（第 0 列）往右找第一个放得下的列。
 * 固定区最多 `PIN_MAX_COLS` 列，越靠右能用的宽度越窄，卡片会收窄，但不窄于最小宽度。
 *
 * @returns 固定区坐标下的位置；放不下返回 `undefined`（提示「固定区放不下了」，不固定）。
 */
export function pinSpot({ rect, pinnedOthers }: PinOptions): GridRect | undefined {
  for (let col = 0; col + MIN_CARD_SIZE.w <= PIN_MAX_COLS; col++) {
    const spot = { col, row: rect.row, w: Math.min(rect.w, PIN_MAX_COLS - col), h: rect.h };
    if (isFree(spot, pinnedOthers)) {
      return spot;
    }
  }
  return undefined;
}

/**
 * 取消固定后卡片在滚动画布里的位置：回到它此刻在屏幕上的位置（行不变，列按屏幕位置换算）；
 * 那里被占就找 2 格以内的空位；再不行按 `placeNewCard`（不带右键格子）的规则放。
 *
 * `view` 必须是取消固定**之后**的那一屏：固定区已经去掉这张卡变窄，滚动位置已经按
 * `scrollColAfterZoneChange` 挪过。卡片原来压在新的固定区里的那部分，按滚动画布最左边一列算。
 */
export function unpinnedRect({ rect, zoneColsAfter, view, scrollOthers }: UnpinOptions): GridRect {
  const screenCol = Math.max(0, rect.col - zoneColsAfter);
  const wanted = { col: view.firstCol + screenCol, row: rect.row, w: rect.w, h: rect.h };
  if (isFree(wanted, scrollOthers)) {
    return wanted;
  }
  return (
    nearestFree(wanted, scrollOthers) ??
    placeNewCard({ preferred: rect, others: scrollOthers, view })
  );
}

/**
 * 固定区宽度变了以后，滚动位置要加多少列（变窄时是负数）。固定区变宽 n 列，滚动画布的左边就往右挪
 * n 列，滚动位置也加 n 列，滚动画布里的卡在屏幕上才不动。
 *
 * 加完小于 0 时调用方要夹到 0（滚到最左边只能停在那，滚动画布里的卡会跟着挪），
 * 并保证画布够宽、真能滚到新位置（按变化后的那一屏算 `scrollCanvasColumnCount`）。
 */
export function scrollShiftForZoneChange({
  zoneColsBefore,
  zoneColsAfter,
}: ZoneChangeOptions): number {
  return zoneColsAfter - zoneColsBefore;
}

/**
 * 画布上只剩一张没固定的卡时它的位置：铺满当前这一屏，即滚动画布看得到的 `view.colCount` 列、全部行。
 * 界面稿用整屏 32 列；有固定区时滚动画布比一屏窄，所以按看得到的列数算。
 */
export function fillScreenRect(view: ScrollView): GridRect {
  return { col: view.firstCol, row: 0, w: view.colCount, h: GRID_ROWS };
}
