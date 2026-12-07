import {
  defineModel,
  hostIdSchema,
  z,
  type CommandContext,
  type Context,
  type HostConnections,
  type HostId,
} from '@openatelier/sdk';
import { messages } from '../../../i18n/messages.ts';
import { FILE_SCENE } from './file-scene.ts';
import { editCommands } from './edit-commands.ts';
import { transferCommands } from './transfer-commands.ts';
import { recentFilesOf } from './recent-files.ts';
import { foundItemOf } from './tree-targets.ts';
import { closedSearch, searchCommands } from './search-commands.ts';
import { TREE_COMMANDS, type TreeCommands } from './tree-commands.ts';
import type { EntryRow } from './tree-rows.ts';
import { clickSelection, moveSelection, selectOnly } from './tree-selection.ts';
import {
  NO_FOLDER_STATE,
  rowKeysOf,
  withExpanded,
  withFocusMoved,
  withFolder,
  withRows,
  type FileTreeState,
  type TreeFolder,
} from './tree-state.ts';
import { TreeStore } from './tree-store.ts';

const folderSchema = z.object({
  hostId: hostIdSchema,
  path: z.string().min(1),
  name: z.string().min(1).nullable(),
});

/** 一张目录树卡存下来的：打开的文件夹，和展开着的文件夹。 */
const persistedSchema = z.object({
  folder: folderSchema.nullable(),
  expanded: z.array(z.string().min(1)),
});

type TreePersisted = z.output<typeof persistedSchema>;

const PERSISTED_VERSION = 1;
// 文件选择器按它记「打开文件夹」上次停在哪，每台电脑分开记
const OPEN_FOLDER_MEMORY_KEY = 'openatelier.files/open-folder';
const NOT_FOUND = -1;

/** 目录树的模型。 */
export type FileTreeModel = typeof fileTreeModel;

/**
 * 本机 host 的 id：打开文件夹先在本机选。
 * @throws 本机 host 还没连上过（还不知道它是哪台）时
 */
function requireLocalHostId(hosts: HostConnections): HostId {
  const localHostId = hosts.local()?.hostId ?? null;
  if (localHostId === null) {
    throw new Error('本机 host 还没连上过，还不知道它是哪台');
  }
  return localHostId;
}

function restoredState(persisted: TreePersisted | undefined): FileTreeState {
  if (persisted === undefined || persisted.folder === null) {
    return NO_FOLDER_STATE;
  }
  return { ...withFolder(persisted.folder), expanded: new Set(persisted.expanded) };
}

function entryRowAt(state: FileTreeState, index: number): EntryRow | undefined {
  const row = state.rows[index];
  return row?.kind === 'entry' ? row : undefined;
}

function focusIndexOf(state: FileTreeState): number {
  const { focus } = state.selection;
  return focus === null ? NOT_FOUND : state.rows.findIndex((row) => row.key === focus);
}

/** 打开一行：文件打开到看文件的卡，文件夹展开或收起；搜着时的文件夹是退出搜索、在树里定位它（需求 0078）。 */
async function openEntry(
  ctx: Context,
  row: EntryRow,
  target: {
    readonly state: FileTreeState;
    readonly store: TreeStore;
    readonly placement: 'rule' | 'new-card';
  },
): Promise<void> {
  const { state, store, placement } = target;
  if (row.isFolder && state.search !== null && state.search.query !== '') {
    const closed = closedSearch(state, row.key);
    store.commit(closed);
    store.search(closed);
    return;
  }
  if (row.isFolder) {
    store.commit(withExpanded(state, { path: row.key, isExpanded: !row.isExpanded }));
    return;
  }
  if (state.folder === null) {
    return;
  }
  const fileTarget = { hostId: state.folder.hostId, path: row.entry.path, name: row.entry.name };
  const found = foundItemOf(state, row.key);
  if (found !== null) {
    recentFilesOf().remember(state.folder.path, found);
  }
  await ctx.open.request({ kind: FILE_SCENE, target: fileTarget, placement });
}

/** 弹文件选择器选一个文件夹；取消时是 `null`。先在当前文件夹那台电脑上选，还没打开过时在本机。 */
async function pickFolder(ctx: Context, hostId: HostId | undefined): Promise<TreeFolder | null> {
  const picked = await ctx.filePicker.pick({
    hostId: hostId ?? requireLocalHostId(ctx.hosts),
    mode: 'directory',
    title: messages.ref('openFolderTitle'),
    subtitle: messages.ref('openFolderSubtitle'),
    confirmLabel: messages.ref('openFolderConfirm'),
    rememberKey: OPEN_FOLDER_MEMORY_KEY,
  });
  const path = picked?.paths[0];
  if (picked === null || path === undefined) {
    return null;
  }
  return { hostId: picked.hostId, path, name: null };
}

function folderCommands(
  ctx: Context,
  store: TreeStore,
): Pick<
  TreeCommands,
  'openFolder' | 'refresh' | 'collapseAll' | 'setExpanded' | 'forgetRecentFolder' | 'noteFocused'
> {
  return {
    openFolder: async ({ path }, { getState }) => {
      if (path !== undefined) {
        store.openFolder({ hostId: requireLocalHostId(ctx.hosts), path, name: null });
        return {};
      }
      const picked = await pickFolder(ctx, getState().folder?.hostId);
      if (picked !== null) {
        store.openFolder(picked);
      }
      return {};
    },
    refresh: (_input, { getState }) => {
      store.refresh(getState());
      return {};
    },
    collapseAll: (_input, { getState }) => {
      store.commit(withRows({ ...getState(), expanded: new Set() }));
      return {};
    },
    setExpanded: (change, { getState }) => {
      store.commit(withExpanded(getState(), change));
      return {};
    },
    forgetRecentFolder: async ({ path }) => {
      await store.forgetRecent(path);
      return {};
    },
    noteFocused: () => {
      store.touchActive();
      return {};
    },
  };
}

function openCommands(
  ctx: Context,
  store: TreeStore,
): Pick<TreeCommands, 'clickRow' | 'openRow' | 'openFocused'> {
  return {
    clickRow: ({ path, isToggle, isRange }, { getState, setState }) => {
      const state = getState();
      const click = { key: path, isToggle, isRange };
      setState({ ...state, selection: clickSelection(state.selection, click, rowKeysOf(state)) });
      return {};
    },
    openRow: async ({ path, placement }, { getState }) => {
      const state = getState();
      const row = entryRowAt(
        state,
        state.rows.findIndex((each) => each.key === path),
      );
      if (row !== undefined) {
        await openEntry(ctx, row, { state, store, placement });
      }
      return {};
    },
    openFocused: async ({ placement }, { getState }) => {
      const state = getState();
      const row = entryRowAt(state, focusIndexOf(state));
      if (row !== undefined) {
        await openEntry(ctx, row, { state, store, placement });
      }
      return {};
    },
  };
}

// 还没停在哪一行时，往下走从第一行开始、往上走从最后一行开始
function startBeforeFirstMove(offset: number, rowCount: number): number {
  return offset > 0 ? NOT_FOUND : rowCount;
}

function moveCommands(): Pick<TreeCommands, 'moveFocusBy' | 'moveFocusTo'> {
  return {
    moveFocusBy: ({ offset, isExtend }, { getState, setState }) => {
      const state = getState();
      const current = focusIndexOf(state);
      const from =
        current === NOT_FOUND ? startBeforeFirstMove(offset, state.rows.length) : current;
      const move = { index: from + offset, isExtend };
      setState(withFocusMoved(state, moveSelection(state.selection, rowKeysOf(state), move)));
      return {};
    },
    moveFocusTo: ({ edge, isExtend }, { getState, setState }) => {
      const state = getState();
      const move = { index: edge === 'first' ? 0 : state.rows.length - 1, isExtend };
      setState(withFocusMoved(state, moveSelection(state.selection, rowKeysOf(state), move)));
      return {};
    },
  };
}

function arrowCommands(store: TreeStore): Pick<TreeCommands, 'expandOrEnter' | 'collapseOrLeave'> {
  return {
    expandOrEnter: (_input, { getState, setState }) => {
      const state = getState();
      const index = focusIndexOf(state);
      const row = entryRowAt(state, index);
      if (row === undefined || !row.isFolder) {
        return {};
      }
      if (!row.isExpanded) {
        store.commit(withExpanded(state, { path: row.key, isExpanded: true }));
        return {};
      }
      const child = state.rows[index + 1];
      if (child?.parentIndex === index && child.kind === 'entry') {
        setState(withFocusMoved(state, selectOnly(child.key)));
      }
      return {};
    },
    collapseOrLeave: (_input, { getState, setState }) => {
      const state = getState();
      const row = entryRowAt(state, focusIndexOf(state));
      if (row?.isExpanded === true) {
        store.commit(withExpanded(state, { path: row.key, isExpanded: false }));
        return {};
      }
      const parent = row === undefined ? undefined : state.rows[row.parentIndex];
      if (parent !== undefined) {
        setState(withFocusMoved(state, selectOnly(parent.key)));
      }
      return {};
    },
  };
}

/** 目录树：一张卡显示一个文件夹，展开收起、选中、打开文件；只读看得见的，盘上变了跟着变。 */
export const fileTreeModel = defineModel({
  type: 'openatelier.files/tree',
  params: z.object({}),
  persisted: persistedSchema,
  persistedVersion: PERSISTED_VERSION,
  commands: TREE_COMMANDS,
  create(ctx: Context, _params: Record<string, never>, persisted: TreePersisted | undefined) {
    const store = new TreeStore(ctx);
    return {
      state: restoredState(persisted),
      start: (self: CommandContext<FileTreeState>) => store.start(self),
      snapshot: (state: FileTreeState): TreePersisted => ({
        folder: state.folder,
        expanded: [...state.expanded],
      }),
      commands: {
        ...folderCommands(ctx, store),
        ...openCommands(ctx, store),
        ...moveCommands(),
        ...arrowCommands(store),
        ...searchCommands(store),
        ...editCommands(ctx, store),
        ...transferCommands(ctx, store),
      },
    };
  },
});
