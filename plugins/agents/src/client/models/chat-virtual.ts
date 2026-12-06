// 时间线只画看得见的那几行：每行的高度不一样（回复长短不一），画过的按实测高度、没画过的按估计高度排，
// 按滚动位置二分找出要画的那一段

// 二分：每次取中间那一行
const HALVES = 2;

/** 每一行从哪里开始，以及整个列表的高度。 */
export interface RowLayout {
  /** 第 i 行的顶边离列表顶边多远。 */
  readonly offsets: readonly number[];
  readonly totalHeight: number;
}

/** 要画的行：从 `first` 到 `end`（不含）。 */
export interface RowRange {
  readonly first: number;
  readonly end: number;
}

/** 滚动区域里列表那一段：滚到哪、看得见多高。 */
export interface ListViewport {
  readonly scrollTop: number;
  readonly height: number;
}

/** 按每行的高度排出位置：量过的用量到的，没量过的用估计的。 */
export function layoutRows(
  keys: readonly string[],
  heights: ReadonlyMap<string, number>,
  estimatedHeight: number,
): RowLayout {
  const offsets: number[] = [];
  let top = 0;
  for (const key of keys) {
    offsets.push(top);
    top += heights.get(key) ?? estimatedHeight;
  }
  return { offsets, totalHeight: top };
}

/** 最后一个顶边不超过 `position` 的行；没有行时为 0。 */
function rowAt(offsets: readonly number[], position: number): number {
  let low = 0;
  let high = offsets.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / HALVES);
    if ((offsets[middle] ?? 0) <= position) {
      low = middle;
    } else {
      high = middle - 1;
    }
  }
  return Math.max(low, 0);
}

/** 看得见的行，上下各多画 `overscan` 那么高，滚得快时边上不露白。 */
export function visibleRows(layout: RowLayout, viewport: ListViewport, overscan: number): RowRange {
  const count = layout.offsets.length;
  if (count === 0) {
    return { first: 0, end: 0 };
  }
  const first = rowAt(layout.offsets, viewport.scrollTop - overscan);
  const last = rowAt(layout.offsets, viewport.scrollTop + viewport.height + overscan);
  return { first, end: Math.min(last + 1, count) };
}
