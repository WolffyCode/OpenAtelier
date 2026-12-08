// 目录树卡的状态和它怎么变：换文件夹、读到的东西变了、展开收起。每次变都重新拍平看得见的行，选中只留看得见的
import type { ClipboardErrorCode, HostId } from '@openatelier/sdk';
import type { ReadFailure } from './read-failure.ts';
import { withDraftRow, type TreeEditing } from './tree-edit.ts';
import type { RecentFolder } from '../../shared/index.ts';
import type { TreeSearch } from './tree-search.ts';
import type { TreeClipboard, TreeTransfer } from './tree-transfer.ts';
import type { UndoEntry } from './tree-undo.ts';
import { flattenRows, type Listing, type TreeRow } from './tree-rows.ts';
import { keepVisible, NO_SELECTION, type TreeSelection } from './tree-selection.ts';

/** 打开的文件夹：哪台电脑上的哪个路径，和显示的名字（host 读第一页时给，界面不自己拆路径；还没读到时为 `null`）。 */
export interface TreeFolder {
  readonly hostId: HostId;
  readonly path: string;
  readonly name: string | null;
}

/** 目录树卡的状态。 */
export interface FileTreeState {
  /** 打开的文件夹；还没打开时为 `null`。 */
  readonly folder: TreeFolder | null;
  /** 读过的文件夹，按路径；根文件夹自己也在里面。 */
  readonly listings: ReadonlyMap<string, Listing>;
  /** 展开着的文件夹的路径；上级收起时它们看不见，但还记着是展开的。 */
  readonly expanded: ReadonlySet<string>;
  /** 树按展开状态拍平的行：读哪些文件夹、订哪些文件夹的变化照它。 */
  readonly treeRows: readonly TreeRow[];
  /** 界面上看得见的行：搜着时是搜索结果拼成的行，不然就是 `treeRows`。 */
  readonly rows: readonly TreeRow[];
  readonly selection: TreeSelection;
  /** ⌘F 搜着时的样子；没在搜时为 `null`（需求 0078）。 */
  readonly search: TreeSearch | null;
  /** 要滚到眼前的那一行（退出搜索时选中的那一项）：它出现在行里时界面滚过去、报一声；没有时为 `null`。 */
  readonly pendingReveal: string | null;
  /** 正在起名字的那一行（新建、改名，需求 0079）；没在起时为 `null`。 */
  readonly editing: TreeEditing | null;
  /** 顶上的提示：上一件事为什么没成，或者上一步为什么不能撤销；没有时为 `null`。 */
  readonly notice: TreeNotice | null;
  /** 拷贝、剪切了哪几项（需求 0083）；还没有时为 `null`。 */
  readonly clipboard: TreeClipboard | null;
  /** 正在拷、挪的一批（粘贴、拖动）；没有时为 `null`。 */
  readonly transfer: TreeTransfer | null;
  /** 能撤销的几步，最近的在最后。 */
  readonly undoStack: readonly UndoEntry[];
  /** 最近打开的文件夹，新的在前（需求 0087）；没打开文件夹时列出来。插件状态里的一份，不存进页签（需求 0115）。 */
  readonly recents: readonly RecentFolder[];
}

/** 改盘上东西、撤销这些事。 */
export type TreeAction =
  'create' | 'rename' | 'trash' | 'reveal' | 'copyItems' | 'moveItems' | 'undo';

/**
 * 顶上的提示：一件事没成（哪件事、为什么），上一步不能撤销（移到废纸篓的、替换过同名项的），或者拷贝路径没写进系统剪贴板
 * （按剪贴板的失败码说）。
 */
export type TreeNotice =
  | { readonly kind: 'failed'; readonly action: TreeAction; readonly failure: ReadFailure }
  | { readonly kind: 'irreversible'; readonly reason: 'trash' | 'replace' }
  | { readonly kind: 'copyFailed'; readonly failure: ClipboardErrorCode };

/** 还没打开文件夹时。 */
export const NO_FOLDER_STATE: FileTreeState = {
  folder: null,
  listings: new Map(),
  expanded: new Set(),
  treeRows: [],
  rows: [],
  selection: NO_SELECTION,
  search: null,
  pendingReveal: null,
  editing: null,
  notice: null,
  clipboard: null,
  transfer: null,
  undoStack: [],
  recents: [],
};

/** 选中的项的路径，按行的顺序（移到废纸篓、拷贝路径对着它们）。 */
export function selectedEntryPaths(state: FileTreeState): string[] {
  return state.rows.flatMap((row) =>
    row.kind === 'entry' && state.selection.selected.has(row.key) ? [row.entry.path] : [],
  );
}

/**
 * 选中的项相对打开的文件夹的路径（拷贝相对路径用），按行的顺序。路径由 host 给、按它那台电脑的写法，
 * 这里只去掉打开的文件夹那一截和后面的分隔符，不自己拆。
 */
export function selectedRelativePaths(state: FileTreeState): string[] {
  const rootPath = state.folder?.path ?? '';
  const isRootEndingWithSeparator = /[/\\]$/u.test(rootPath);
  const cut = isRootEndingWithSeparator ? rootPath.length : rootPath.length + 1;
  return selectedEntryPaths(state).map((path) => path.slice(cut));
}

/** 顶上换成「这件事没成」的提示。 */
export function withFailure(
  state: FileTreeState,
  failed: { readonly action: TreeAction; readonly failure: ReadFailure },
): FileTreeState {
  return { ...state, notice: { kind: 'failed', ...failed } };
}

/** 看得见的行的键，按顺序。 */
export function rowKeysOf(state: FileTreeState): string[] {
  return state.rows.map((row) => row.key);
}

function isSearching(search: TreeSearch | null): search is TreeSearch {
  return search !== null && search.query !== '';
}

/**
 * 按现在的读到的东西和展开状态重拍树的行，再定界面上看得见的行（搜着时是结果）；选中的行看不见了就不再选中，
 * 键盘停的行看不见了停到 `fallback`。
 */
export function withRows(state: FileTreeState, fallback: string | null = null): FileTreeState {
  if (state.folder === null) {
    return state;
  }
  const treeRows = flattenRows(state.folder.path, state.listings, state.expanded);
  const { editing } = state;
  const shownTree =
    editing?.kind === 'create' ? withDraftRow(treeRows, editing, state.folder.path) : treeRows;
  const rows = isSearching(state.search) ? state.search.rows : shownTree;
  const visible = new Set(rows.map((row) => row.key));
  // 要滚到眼前的那一行可能还在读它的上级，先当它看得见，选中别丢
  if (state.pendingReveal !== null) {
    visible.add(state.pendingReveal);
  }
  return { ...state, treeRows, rows, selection: keepVisible(state.selection, visible, fallback) };
}

/** 键盘挪了选中：换上新的选中，键盘停到的那一行要滚到眼前。 */
export function withFocusMoved(state: FileTreeState, selection: TreeSelection): FileTreeState {
  return { ...state, selection, pendingReveal: selection.focus };
}

/** 换上新的搜索样子（`null` 是退出搜索），重定看得见的行。 */
export function withSearch(state: FileTreeState, search: TreeSearch | null): FileTreeState {
  return withRows({ ...state, search });
}

/** 打开一个文件夹：之前读的、展开的、选中的都清掉。 */
export function withFolder(folder: TreeFolder): FileTreeState {
  return { ...NO_FOLDER_STATE, folder };
}

/** 展开或收起一个文件夹；收起时键盘停在它里面的话停到它自己。 */
export function withExpanded(
  state: FileTreeState,
  change: { readonly path: string; readonly isExpanded: boolean },
): FileTreeState {
  if (state.expanded.has(change.path) === change.isExpanded) {
    return state;
  }
  const expanded = new Set(state.expanded);
  if (change.isExpanded) {
    expanded.add(change.path);
  } else {
    expanded.delete(change.path);
  }
  return withRows({ ...state, expanded }, change.isExpanded ? null : change.path);
}

/** 看得见的、展开着的文件夹（包括根文件夹）：要读、要订它们的变化。 */
export function visibleFolders(state: FileTreeState): string[] {
  if (state.folder === null) {
    return [];
  }
  const folders = state.treeRows.flatMap((row) =>
    row.kind === 'entry' && row.isExpanded ? [row.key] : [],
  );
  return [state.folder.path, ...folders];
}
