// 行高不一样的长列表只画看得见的那几行（对话时间线、agent对话树）：画过的按实测高度、没画过的按估计高度排，
// 按滚动位置二分找出要画的那一段。行高固定的列表用不上这一套，按算术直接算就行
// （比如文件选择器的 plugins/file-picker/src/client/models/visible-range.ts）。
// 只给视图用：量高度要 DOM，模型那一面（不带 DOM 的核心程序）依赖不了 ui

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

/** 视口顶边落在哪一行、落在这一行里多深。 */
export interface RowAnchor {
  readonly key: string;
  readonly depth: number;
}

/**
 * 视口顶边（离列表顶边 `top`）落在哪一行：往上翻之前记下它，加载进来以后按这一行的新位置滚回去，
 * 看着的那一条不跳。没有行时为 `null`。
 */
export function anchorAt(
  layout: RowLayout,
  keys: readonly string[],
  top: number,
): RowAnchor | null {
  const index = rowAt(layout.offsets, top);
  const key = keys[index];
  return key === undefined ? null : { key, depth: top - (layout.offsets[index] ?? 0) };
}
