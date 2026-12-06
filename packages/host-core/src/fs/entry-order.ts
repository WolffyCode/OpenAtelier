/** 列表按什么排：名字、修改时间、大小、种类，升序或降序。文件夹总在前面，跟访达一样。 */
export interface EntryOrder {
  readonly by: 'name' | 'mtime' | 'size' | 'kind';
  readonly dir: 'asc' | 'desc';
}

/** 排序要用到的一项：排序键和扩展名在读目录时就算好，修改时间和大小只有取过文件信息才有。 */
export interface SortableEntry {
  readonly name: string;
  readonly sortKey: string;
  readonly extension: string;
  /** 文件夹，或者指向文件夹的链接；应用包当文件。 */
  readonly isFolder: boolean;
  readonly mtimeMs?: number | undefined;
  readonly size?: number | undefined;
}

/** 不传排序时：按名字升序。 */
export const DEFAULT_ORDER: EntryOrder = { by: 'name', dir: 'asc' };

const DIGIT_RUN = /\d+/gu;
const LEADING_ZEROS = /^0+(?=\d)/u;
// 数字串前面记它的位数：位数少的数小，位数一样再逐位比。文件名最长 255 个字节，三位够用
const DIGIT_COUNT_WIDTH = 3;
const UNKNOWN_NUMBER = -1;

/**
 * 名字的排序键：NFC 规范化、转小写、数字串按数值比（`file2` 在 `file10` 前面），排出来跟访达的名字排序一样。
 * 没有用系统的本地化排序：10 万项时它要一次阻塞 90 毫秒，先算好键再按字符串比只要 15 毫秒（需求 0031）。
 */
export function sortKeyOf(name: string): string {
  return name
    .normalize('NFC')
    .toLowerCase()
    .replace(DIGIT_RUN, (digits) => {
      const significant = digits.replace(LEADING_ZEROS, '');
      return String(significant.length).padStart(DIGIT_COUNT_WIDTH, '0') + significant;
    });
}

/** 小写的扩展名，不带点；没有扩展名、或者是点开头的名字（`.bashrc`）时是空串。 */
export function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  if (dot <= 0) {
    return '';
  }
  return name
    .slice(dot + 1)
    .normalize('NFC')
    .toLowerCase();
}

function compareText(left: string, right: string): number {
  if (left === right) {
    return 0;
  }
  return left < right ? -1 : 1;
}

// 名字排序键一样时（`file7` 和 `file007`、大小写不同）按原名，次序才唯一
function compareNames(left: SortableEntry, right: SortableEntry): number {
  return compareText(left.sortKey, right.sortKey) || compareText(left.name, right.name);
}

const PRIMARY_COMPARATORS: Readonly<
  Record<EntryOrder['by'], (left: SortableEntry, right: SortableEntry) => number>
> = {
  name: compareNames,
  mtime: (left, right) => (left.mtimeMs ?? UNKNOWN_NUMBER) - (right.mtimeMs ?? UNKNOWN_NUMBER),
  size: (left, right) => (left.size ?? UNKNOWN_NUMBER) - (right.size ?? UNKNOWN_NUMBER),
  kind: (left, right) => compareText(left.extension, right.extension),
};

/** 按 `order` 比两项：文件夹总在前面；主键相同时按名字升序。 */
export function compareEntries(
  order: EntryOrder,
  left: SortableEntry,
  right: SortableEntry,
): number {
  if (left.isFolder !== right.isFolder) {
    return left.isFolder ? -1 : 1;
  }
  const primary = PRIMARY_COMPARATORS[order.by](left, right);
  if (primary !== 0) {
    return order.dir === 'asc' ? primary : -primary;
  }
  return compareNames(left, right);
}

/** 排序要不要每一项的修改时间或大小。 */
export function needsDetails(order: EntryOrder): boolean {
  return order.by === 'mtime' || order.by === 'size';
}
