// 一件事对着哪：对着哪一行、东西放进哪个文件夹、选中的那几项各在哪个文件夹里、能不能拖到一个文件夹里。
// 新建、粘贴、拖动、改名都按这里定（需求 0079、0083）
import type { FileItem, FsFoundItem } from '@openatelier/sdk';
import { ancestorIndexes, type EntryRow } from './tree-rows.ts';
import type { FileTreeState } from './tree-state.ts';

const NOT_FOUND = -1;

/** 对着哪一行：给了路径（右键的那一行）就是那一行，没给（快捷键）就是键盘停着的那一行；不是文件、文件夹的行不算。 */
export function targetRow(
  state: FileTreeState,
  path: string | undefined,
): { readonly row: EntryRow; readonly index: number } | null {
  const key = path ?? state.selection.focus;
  const index = state.rows.findIndex((row) => row.key === key);
  const row = state.rows[index];
  return row?.kind === 'entry' ? { row, index } : null;
}

/** 一行在哪个文件夹里：上一级那一行，最外层的在根文件夹里。 */
export function parentPathOf(state: FileTreeState, index: number, rootPath: string): string {
  const parentIndex = state.rows[index]?.parentIndex ?? NOT_FOUND;
  return state.rows[parentIndex]?.key ?? rootPath;
}

/** 新建、粘贴放进哪个文件夹：对着文件夹就是它，对着文件就是它所在的文件夹，没对着哪一行就是根文件夹（照 VS Code）。 */
export function folderTargetOf(
  state: FileTreeState,
  near: string | undefined,
  rootPath: string,
): string {
  const target = targetRow(state, near);
  if (target === null) {
    return rootPath;
  }
  return target.row.isFolder ? target.row.key : parentPathOf(state, target.index, rootPath);
}

/** 这几个路径在看得见的行里各是哪一项、在哪个文件夹里，按行的顺序；看不见的不算。 */
export function itemsOf(state: FileTreeState, paths: readonly string[]): FileItem[] {
  const rootPath = state.folder?.path;
  if (rootPath === undefined) {
    return [];
  }
  const wanted = new Set(paths);
  return state.rows.flatMap((row, index) => {
    if (row.kind !== 'entry' || !wanted.has(row.key)) {
      return [];
    }
    const { path, name } = row.entry;
    return [{ path, name, parent: parentPathOf(state, index, rootPath), isFolder: row.isFolder }];
  });
}

/**
 * 拖着的这几项能不能放进第 `targetIndex` 行那个文件夹（`-1` 是根文件夹）：不能放进拖着的项自己、也不能放进它里面；
 * 挪的时候都已经在那个文件夹里了也不算（放下去什么都不变）。
 */
export function canDropInto(
  state: FileTreeState,
  drag: { readonly items: readonly FileItem[]; readonly isCopy: boolean },
  targetIndex: number,
): boolean {
  const target = state.rows[targetIndex]?.key ?? state.folder?.path;
  if (target === undefined || drag.items.length === 0) {
    return false;
  }
  const dragged = new Set(drag.items.map((item) => item.path));
  const chain = [...ancestorIndexes(state.rows, targetIndex), targetIndex];
  const isIntoItself = chain.some((index) => dragged.has(state.rows[index]?.key ?? ''));
  const isAlreadyThere = drag.items.every((item) => item.parent === target);
  return !isIntoItself && (drag.isCopy || !isAlreadyThere);
}

/**
 * 看得见的一项写成文件清单里找到的样子：从打开的文件夹下面第一层到它自己的每一段（⌘P 的最近打开、在树里定位用，需求 0092）；
 * 不在看得见的行里时为 `null`。
 */
export function foundItemOf(state: FileTreeState, path: string): FsFoundItem | null {
  const index = state.rows.findIndex((row) => row.key === path);
  const row = state.rows[index];
  if (row?.kind !== 'entry') {
    return null;
  }
  const segments = [...ancestorIndexes(state.rows, index), index].flatMap((at) => {
    const each = state.rows[at];
    return each?.kind === 'entry' ? [{ label: each.entry.name, path: each.key }] : [];
  });
  return { path, kind: row.isFolder ? 'dir' : 'file', segments, hits: [] };
}
