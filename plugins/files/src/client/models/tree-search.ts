// 目录树里找（需求 0078）：⌘F 的结果拼成一棵只有对上的项和它们上级的树；打字定位在看得见的行里找
import type { FsEntry, FsFoundItem } from '@openatelier/sdk';
import type { EntryRow, TreeRow } from './tree-rows.ts';

/** ⌘F 搜着时的样子：搜索框里的字、要不要连续匹配，和最后一次查到的东西。 */
export interface TreeSearch {
  readonly query: string;
  readonly isContiguous: boolean;
  /** `searching` 在等这次查询回来；`ready` 查到了；`failed` 查失败了。搜索框空着时是 `idle`。 */
  readonly phase: 'idle' | 'searching' | 'ready' | 'failed';
  readonly isTruncated: boolean;
  /** 结果拼成的行：对上的项和它们的上级，全展开。 */
  readonly rows: readonly EntryRow[];
}

/** 刚打开、搜索框还空着的搜索。 */
export const EMPTY_SEARCH: TreeSearch = {
  query: '',
  isContiguous: false,
  phase: 'idle',
  isTruncated: false,
  rows: [],
};

interface ResultNode {
  readonly path: string;
  readonly name: string;
  kind: 'dir' | 'file';
  hits: readonly number[];
  readonly children: Map<string, ResultNode>;
}

const NAME_COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const NO_HITS: readonly number[] = [];
const NOT_FOUND = -1;

// 跟树里一样：文件夹在前，名字按自然顺序
function compareNodes(left: ResultNode, right: ResultNode): number {
  const byKind = Number(right.kind === 'dir') - Number(left.kind === 'dir');
  return byKind === 0 ? NAME_COLLATOR.compare(left.name, right.name) : byKind;
}

function addItem(roots: Map<string, ResultNode>, item: FsFoundItem): void {
  let level = roots;
  for (const [index, segment] of item.segments.entries()) {
    const isItself = index === item.segments.length - 1;
    const existing = level.get(segment.path);
    const node = existing ?? {
      path: segment.path,
      name: segment.label,
      kind: 'dir',
      hits: NO_HITS,
      children: new Map(),
    };
    if (isItself) {
      node.kind = item.kind;
      node.hits = item.hits;
    }
    level.set(segment.path, node);
    level = node.children;
  }
}

function entryOf(node: ResultNode): FsEntry {
  return { name: node.name, path: node.path, kind: node.kind, hidden: false, readable: true };
}

function appendNodes(
  rows: EntryRow[],
  nodes: ReadonlyMap<string, ResultNode>,
  place: { readonly depth: number; readonly parentIndex: number },
): void {
  for (const node of [...nodes.values()].toSorted(compareNodes)) {
    const index = rows.length;
    const isFolder = node.kind === 'dir';
    rows.push({
      kind: 'entry',
      key: node.path,
      entry: entryOf(node),
      depth: place.depth,
      parentIndex: place.parentIndex,
      isFolder,
      isExpanded: isFolder && node.children.size > 0,
      isLoading: false,
      hits: node.hits,
    });
    appendNodes(rows, node.children, { depth: place.depth + 1, parentIndex: index });
  }
}

/** 查到的项拼成行：对上的项和它们的上级（上级由 host 拆好的各级给出），文件夹在前、按名字排，全展开。 */
export function searchRowsOf(items: readonly FsFoundItem[]): EntryRow[] {
  const roots = new Map<string, ResultNode>();
  items.forEach((item) => addItem(roots, item));
  const rows: EntryRow[] = [];
  appendNodes(rows, roots, { depth: 0, parentIndex: NOT_FOUND });
  return rows;
}

function nameOfRow(row: TreeRow | undefined): string {
  return row?.kind === 'entry' ? row.entry.name.toLowerCase() : '';
}

/**
 * 打字定位：从 `start` 那一行起往下（到底了从头接着）找名字开头对上的，没有就找名字里含这段字的；都没有是 -1。
 * 照访达和 VS Code，只在看得见的行里找。
 */
export function typeToFindIndex(
  rows: readonly TreeRow[],
  search: { readonly typed: string; readonly start: number },
): number {
  const typed = search.typed.toLowerCase();
  const order = rows.map((_row, offset) => (Math.max(0, search.start) + offset) % rows.length);
  const byPrefix = order.find((index) => nameOfRow(rows[index]).startsWith(typed));
  if (byPrefix !== undefined) {
    return byPrefix;
  }
  return order.find((index) => nameOfRow(rows[index]).includes(typed)) ?? NOT_FOUND;
}
