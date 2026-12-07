// 只留前 N 名：堆顶是留下的里面最差的那一个，比它好才换进来，不对全部命中排序（10 万项里对上几万项时也只要几毫秒）

/** 留下的一名：排序要比的分数、路径长短和路径，和它本身。 */
export interface Ranked<Item> {
  readonly item: Item;
  readonly score: number;
  readonly relative: string;
}

/** 前一名比后一名好时为负：分高的在前，同分时路径短的在前，再按路径。 */
function compareRanked<Item>(left: Ranked<Item>, right: Ranked<Item>): number {
  const byScore = right.score - left.score;
  if (byScore !== 0) {
    return byScore;
  }
  const byLength = left.relative.length - right.relative.length;
  if (byLength !== 0) {
    return byLength;
  }
  return left.relative < right.relative ? -1 : 1;
}

// 二叉堆：第 i 个的两个孩子是 2i+1、2i+2
const BRANCHING = 2;

function isWorse<Item>(left: Ranked<Item>, right: Ranked<Item>): boolean {
  return compareRanked(left, right) > 0;
}

/** 只留前 `limit` 名的一张表。 */
export class TopMatches<Item> {
  private readonly heap: Ranked<Item>[] = [];
  private readonly limit: number;
  /** 一共对上了几项（不只是留下的）。 */
  count = 0;

  constructor(limit: number) {
    this.limit = limit;
  }

  add(ranked: Ranked<Item>): void {
    this.count += 1;
    if (this.heap.length < this.limit) {
      this.heap.push(ranked);
      this.siftUp(this.heap.length - 1);
      return;
    }
    const worst = this.heap[0];
    if (worst !== undefined && isWorse(worst, ranked)) {
      this.heap[0] = ranked;
      this.siftDown(0);
    }
  }

  /** 留下的，从好到差。 */
  sorted(): Ranked<Item>[] {
    return this.heap.toSorted(compareRanked);
  }

  private swap(left: number, right: number): void {
    const held = this.heap[left];
    const other = this.heap[right];
    if (held !== undefined && other !== undefined) {
      this.heap[left] = other;
      this.heap[right] = held;
    }
  }

  private isWorseAt(left: number, right: number): boolean {
    const leftItem = this.heap[left];
    const rightItem = this.heap[right];
    return leftItem !== undefined && rightItem !== undefined && isWorse(leftItem, rightItem);
  }

  private siftUp(start: number): void {
    let at = start;
    while (at > 0) {
      const parent = Math.floor((at - 1) / BRANCHING);
      if (!this.isWorseAt(at, parent)) {
        return;
      }
      this.swap(at, parent);
      at = parent;
    }
  }

  private siftDown(start: number): void {
    let at = start;
    for (;;) {
      const left = at * BRANCHING + 1;
      const right = left + 1;
      let worst = at;
      if (this.isWorseAt(left, worst)) {
        worst = left;
      }
      if (this.isWorseAt(right, worst)) {
        worst = right;
      }
      if (worst === at) {
        return;
      }
      this.swap(at, worst);
      at = worst;
    }
  }
}
