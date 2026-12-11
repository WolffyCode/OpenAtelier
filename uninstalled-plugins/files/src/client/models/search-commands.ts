// 目录树里找的命令（需求 0078）：⌘F 打开、改字、开关连续匹配、退出并在树里定位，和打字定位
import type { TreeCommands } from './tree-commands.ts';
import { ancestorIndexes } from './tree-rows.ts';
import { EMPTY_SEARCH, typeToFindIndex } from './tree-search.ts';
import { selectOnly } from './tree-selection.ts';
import { withFocusMoved, withRows, withSearch, type FileTreeState } from './tree-state.ts';
import type { TreeStore } from './tree-store.ts';

type SearchCommandName =
  | 'openSearch'
  | 'setSearchQuery'
  | 'setSearchContiguous'
  | 'closeSearch'
  | 'revealDone'
  | 'typeToFind';

const NOT_FOUND = -1;

/**
 * 退出搜索：树回到原来的样子；`revealPath` 那一项（搜着时键盘停着的）在树里展开上级、选中，等它出现在行里时界面滚过去。
 * 上级是谁从结果的行里认（host 拆好的各级），界面不自己拆路径。
 */
export function closedSearch(state: FileTreeState, revealPath: string | null): FileTreeState {
  const index =
    revealPath === null ? NOT_FOUND : state.rows.findIndex((row) => row.key === revealPath);
  if (revealPath === null || index === NOT_FOUND) {
    return withSearch(state, null);
  }
  const ancestors = ancestorIndexes(state.rows, index).flatMap((at) => state.rows[at]?.key ?? []);
  const expanded = new Set([...state.expanded, ...ancestors]);
  return withRows({
    ...state,
    search: null,
    expanded,
    selection: selectOnly(revealPath),
    pendingReveal: revealPath,
  });
}

function changeSearch(
  store: TreeStore,
  state: FileTreeState,
  change: { readonly query?: string; readonly isContiguous?: boolean },
): void {
  const current = state.search ?? EMPTY_SEARCH;
  const query = change.query ?? current.query;
  const phase = query === '' ? 'idle' : 'searching';
  // 结果回来之前接着显示上一次的，打一个字树不会闪
  const next = withSearch(state, { ...current, ...change, phase });
  store.commit(next);
  store.search(next);
}

/** 目录树里找的命令。 */
export function searchCommands(store: TreeStore): Pick<TreeCommands, SearchCommandName> {
  return {
    openSearch: (_input, { getState }) => {
      const state = getState();
      if (state.folder !== null && state.search === null) {
        store.commit(withSearch(state, EMPTY_SEARCH));
      }
      return {};
    },
    setSearchQuery: ({ query }, { getState }) => {
      changeSearch(store, getState(), { query });
      return {};
    },
    setSearchContiguous: ({ isContiguous }, { getState }) => {
      changeSearch(store, getState(), { isContiguous });
      return {};
    },
    closeSearch: (_input, { getState }) => {
      const state = getState();
      const closed = closedSearch(state, state.selection.focus);
      store.commit(closed);
      // 退出了：还没回来的那次查询不要了
      store.search(closed);
      return {};
    },
    revealDone: (_input, { getState, setState }) => {
      setState({ ...getState(), pendingReveal: null });
      return {};
    },
    typeToFind: ({ typed }, { getState, setState }) => {
      const state = getState();
      const focus = state.rows.findIndex((row) => row.key === state.selection.focus);
      const found = typeToFindIndex(state.rows, { typed, start: Math.max(0, focus) });
      const key = state.rows[found]?.key;
      if (key !== undefined) {
        setState(withFocusMoved(state, selectOnly(key)));
      }
      return {};
    },
  };
}
