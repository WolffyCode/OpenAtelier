import { yieldToEventLoop } from './concurrency.ts';

/** 比两项：前一项该排前面时为负；列目录用的比较不会把两项判成相等（名字在同一个目录里唯一）。 */
export type Compare<Item> = (left: Item, right: Item) => number;

// 一段排这么多项（几毫秒）；归并时每挪这么多项让出一次
const SORT_SLICE_LENGTH = 4096;
const MERGE_YIELD_EVERY = 16_384;
// 两两归并
const RUNS_PER_MERGE = 2;

async function mergeSorted<Item extends object>(
  runs: { readonly left: readonly Item[]; readonly right: readonly Item[] },
  compare: Compare<Item>,
): Promise<Item[]> {
  const { left, right } = runs;
  const merged: Item[] = [];
  let leftIndex = 0;
  let rightIndex = 0;
  for (;;) {
    const leftItem = left[leftIndex];
    const rightItem = right[rightIndex];
    if (leftItem === undefined || rightItem === undefined) {
      break;
    }
    // 相等时先取左边，跟 toSorted 一样稳定
    if (compare(rightItem, leftItem) < 0) {
      merged.push(rightItem);
      rightIndex += 1;
    } else {
      merged.push(leftItem);
      leftIndex += 1;
    }
    if (merged.length % MERGE_YIELD_EVERY === 0) {
      await yieldToEventLoop();
    }
  }
  return merged.concat(left.slice(leftIndex), right.slice(rightIndex));
}

/**
 * 排序，结果跟 `toSorted` 一样，但不一口气占着事件循环：先一段一段排好，再两两归并，每做一批让出一次。
 * 10 万项一次排完要 45～110 毫秒 CPU（需求 0031 实测），超过事件循环单次阻塞的指标。
 */
export async function sortInSlices<Item extends object>(
  items: readonly Item[],
  compare: Compare<Item>,
): Promise<Item[]> {
  if (items.length <= SORT_SLICE_LENGTH) {
    return items.toSorted(compare);
  }
  let runs: Item[][] = [];
  for (let start = 0; start < items.length; start += SORT_SLICE_LENGTH) {
    runs.push(items.slice(start, start + SORT_SLICE_LENGTH).toSorted(compare));
    await yieldToEventLoop();
  }
  while (runs.length > 1) {
    const next: Item[][] = [];
    for (let index = 0; index < runs.length; index += RUNS_PER_MERGE) {
      const left = runs[index] ?? [];
      const right = runs[index + 1] ?? [];
      next.push(await mergeSorted({ left, right }, compare));
    }
    runs = next;
  }
  return runs[0] ?? [];
}

// 二分找 `item` 在排好的 `sorted` 里该插的位置：插在相等的项后面，跟稳定排序一致
function insertionIndexOf<Item extends object>(
  sorted: readonly Item[],
  item: Item,
  compare: Compare<Item>,
): number {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    const candidate = sorted[middle];
    const isBeforeCandidate = candidate !== undefined && compare(item, candidate) < 0;
    if (isBeforeCandidate) {
      high = middle;
    } else {
      low = middle + 1;
    }
  }
  return low;
}

/**
 * 挑出最前面的 `count` 项，排好返回，跟 `toSorted(compare).slice(0, count)` 一样。只扫一遍、留着眼下最前面的那几项：
 * 10 万项里挑 200 项约 11 万次比较，排完全部要 170 万次。
 */
export function firstSorted<Item extends object>(
  items: readonly Item[],
  count: number,
  compare: Compare<Item>,
): Item[] {
  const best: Item[] = [];
  for (const item of items) {
    const last = best.at(-1);
    const isFull = best.length >= count;
    const isBehindAll = last === undefined || compare(item, last) >= 0;
    if (isFull && isBehindAll) {
      continue;
    }
    best.splice(insertionIndexOf(best, item, compare), 0, item);
    if (best.length > count) {
      best.pop();
    }
  }
  return best;
}
