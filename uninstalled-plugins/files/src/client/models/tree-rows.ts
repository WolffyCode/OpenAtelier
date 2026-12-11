// 树拍平成「看得见的行」：从根往下，只走展开着的文件夹。展开、收起、读到新的一页、盘上有变化时整个重拍一次，
// 只走看得见的那部分，5 万行也只要几毫秒；视图按固定行高只画屏幕里的那几十行
import { FS_HIDDEN_NAMES, type FsEntry } from '@openatelier/sdk';
import type { ReadFailure } from './read-failure.ts';

/**
 * 一个读过的文件夹：读到的项（照 host 的顺序，已经去掉不显示的）和读到哪了。`loading` 第一页还没到；`partial` 有了前面几页、
 * 后面还在读；`ready` 读完了；`failed` 读失败，`failure` 是原因。`isStale` 是收起时退订了，再展开先用它、同时重读。
 */
export interface Listing {
  readonly entries: readonly FsEntry[];
  readonly phase: 'loading' | 'partial' | 'ready' | 'failed';
  readonly failure: ReadFailure | null;
  readonly isStale: boolean;
}

/** 文件夹里的一项占的一行。`parentIndex` 是它上级那一行在行数组里的位置，最外层是 -1。 */
export interface EntryRow {
  readonly kind: 'entry';
  readonly key: string;
  readonly entry: FsEntry;
  readonly depth: number;
  readonly parentIndex: number;
  readonly isFolder: boolean;
  readonly isExpanded: boolean;
  /** 展开着、第一页还没读到。 */
  readonly isLoading: boolean;
  /** 搜索时名字里命中的字的位置（需求 0078）；不在搜索时是空的。 */
  readonly hits: readonly number[];
}

/** 展开的文件夹读失败时，它下面一行写原因。 */
interface FailureRow {
  readonly kind: 'failure';
  readonly key: string;
  readonly depth: number;
  readonly parentIndex: number;
  readonly failure: ReadFailure;
}

/** 新建文件、文件夹时名字框占的那一行（需求 0079）。 */
export interface DraftRow {
  readonly kind: 'draft';
  readonly key: string;
  readonly depth: number;
  readonly parentIndex: number;
  readonly isFolder: boolean;
}

/** 新建时名字框那一行的键。 */
export const DRAFT_KEY = '\u0000draft';

/** 树里的一行。 */
export type TreeRow = EntryRow | FailureRow | DraftRow;

// 版本库的数据目录、.DS_Store 这些：跟文件清单同一份名单，在文件契约里
const HIDDEN_NAMES: ReadonlySet<string> = new Set(FS_HIDDEN_NAMES);
const FAILURE_KEY_SUFFIX = '\u0000failure';
const NO_HITS: readonly number[] = [];
const NOT_FOUND = -1;

/** 文件夹，或者指向文件夹的链接；Mac 的应用包当文件。 */
export function isFolderEntry(entry: FsEntry): boolean {
  return entry.kind === 'dir' || entry.linkTarget?.kind === 'dir';
}

/** 树里显不显示这一项：版本库的数据目录、`.DS_Store` 这些不显示。 */
export function isShownEntry(entry: FsEntry): boolean {
  return !HIDDEN_NAMES.has(entry.name);
}

function appendFolder(
  rows: TreeRow[],
  folder: { readonly path: string; readonly depth: number; readonly parentIndex: number },
  tree: { readonly listings: ReadonlyMap<string, Listing>; readonly expanded: ReadonlySet<string> },
): void {
  const listing = tree.listings.get(folder.path);
  if (listing === undefined) {
    return;
  }
  if (listing.phase === 'failed') {
    const failure = listing.failure ?? 'other';
    const key = folder.path + FAILURE_KEY_SUFFIX;
    rows.push({
      kind: 'failure',
      key,
      depth: folder.depth,
      parentIndex: folder.parentIndex,
      failure,
    });
    return;
  }
  for (const entry of listing.entries) {
    const isFolder = isFolderEntry(entry);
    const isExpanded = isFolder && tree.expanded.has(entry.path);
    const childListing = isExpanded ? tree.listings.get(entry.path) : undefined;
    const isLoading =
      isExpanded && (childListing === undefined || childListing.phase === 'loading');
    const index = rows.length;
    rows.push({
      kind: 'entry',
      key: entry.path,
      entry,
      depth: folder.depth,
      parentIndex: folder.parentIndex,
      isFolder,
      isExpanded,
      isLoading,
      hits: NO_HITS,
    });
    if (isExpanded) {
      appendFolder(rows, { path: entry.path, depth: folder.depth + 1, parentIndex: index }, tree);
    }
  }
}

/** 从根文件夹往下，按展开状态拍平成看得见的行。根文件夹自己不占一行（它的名字在树上面那一行）。 */
export function flattenRows(
  rootPath: string,
  listings: ReadonlyMap<string, Listing>,
  expanded: ReadonlySet<string>,
): TreeRow[] {
  const rows: TreeRow[] = [];
  appendFolder(rows, { path: rootPath, depth: 0, parentIndex: NOT_FOUND }, { listings, expanded });
  return rows;
}

/** 这一行的各级上级，从最外层到它的直接上级。 */
export function ancestorIndexes(rows: readonly TreeRow[], index: number): number[] {
  const chain: number[] = [];
  let parent = rows[index]?.parentIndex ?? NOT_FOUND;
  while (parent !== NOT_FOUND) {
    chain.unshift(parent);
    parent = rows[parent]?.parentIndex ?? NOT_FOUND;
  }
  return chain;
}
