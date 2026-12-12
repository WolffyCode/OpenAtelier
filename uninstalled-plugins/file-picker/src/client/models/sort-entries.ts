// 排序在客户端做：种类名是界面按语言翻出来的字，只有客户端排得了；按字母跳、筛当前目录也都要整份目录在客户端。
// 排序方式用文件契约的 FsSort，规则也跟后台一样：文件夹总在前面，名字 NFC 后按自然顺序比
import type { FsSort } from '@openatelier/sdk';

/** 一个目录怎么显示：排序方式，显不显示隐藏文件。 */
export interface ListingView {
  readonly order: FsSort;
  readonly shouldShowHidden: boolean;
}

/**
 * 排序要用到的一项的值。`isFolder` 包括指向文件夹的链接，Mac 的应用包不算；修改时间、大小还没读到时不给。
 * `kindLabel` 是界面显示的种类名。
 */
export interface SortKey {
  readonly name: string;
  readonly isFolder: boolean;
  readonly isHidden: boolean;
  readonly kindLabel: string;
  readonly modifiedAt?: number;
  readonly size?: number;
}

// 不分大小写，数字按数值比；同一个字的 NFC、NFD 写法 ICU 比出来相等
const NAME_COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

interface KeyedEntry<T> {
  readonly entry: T;
  readonly key: SortKey;
}

type KeyComparator = (left: SortKey, right: SortKey) => number;

function compareNames(left: SortKey, right: SortKey): number {
  return NAME_COLLATOR.compare(left.name, right.name);
}

/** 按某个数值比，还没读到值的不论升降序都排最后；值一样按名称升序。 */
function compareNumbers(
  valueOf: (key: SortKey) => number | undefined,
  sign: number,
): KeyComparator {
  return (left, right) => {
    const leftValue = valueOf(left);
    const rightValue = valueOf(right);
    if (leftValue === undefined || rightValue === undefined) {
      const missingCount = Number(leftValue === undefined) - Number(rightValue === undefined);
      return missingCount === 0 ? compareNames(left, right) : missingCount;
    }
    return (leftValue - rightValue) * sign || compareNames(left, right);
  };
}

function comparatorFor(order: FsSort): KeyComparator {
  const sign = order.dir === 'asc' ? 1 : -1;
  const comparators: Readonly<Record<FsSort['by'], KeyComparator>> = {
    name: (left, right) => compareNames(left, right) * sign,
    kind: (left, right) =>
      NAME_COLLATOR.compare(left.kindLabel, right.kindLabel) * sign || compareNames(left, right),
    mtime: compareNumbers((key) => key.modifiedAt, sign),
    size: compareNumbers((key) => key.size, sign),
  };
  return comparators[order.by];
}

function sortListing<T>(
  entries: readonly T[],
  view: ListingView,
  keyOf: (entry: T) => SortKey,
): readonly T[] {
  const compareKeys = comparatorFor(view.order);
  const keyed: KeyedEntry<T>[] = entries
    .map((entry) => ({ entry, key: keyOf(entry) }))
    .filter(({ key }) => view.shouldShowHidden || !key.isHidden);
  keyed.sort((left, right) => {
    const folderFirst = Number(right.key.isFolder) - Number(left.key.isFolder);
    return folderFirst || compareKeys(left.key, right.key);
  });
  return keyed.map(({ entry }) => entry);
}

function signatureOf(view: ListingView): string {
  return `${view.order.by}|${view.order.dir}|${String(view.shouldShowHidden)}`;
}

/**
 * 做一个排目录内容的函数：文件夹总在前面，再按排序方式排，按设置去掉隐藏文件。
 * 同一份目录（同一个数组）、同样的设置只排一次，再问直接给上次的结果，滚动和按键时不重排。
 * 目录内容变了要换一个新数组传进来。
 */
export function createListingSorter<T>(
  keyOf: (entry: T) => SortKey,
): (entries: readonly T[], view: ListingView) => readonly T[] {
  const sortedByListing = new WeakMap<readonly T[], { signature: string; sorted: readonly T[] }>();
  return (entries, view) => {
    const signature = signatureOf(view);
    const cached = sortedByListing.get(entries);
    if (cached?.signature === signature) {
      return cached.sorted;
    }
    const sorted = sortListing(entries, view, keyOf);
    sortedByListing.set(entries, { signature, sorted });
    return sorted;
  };
}
