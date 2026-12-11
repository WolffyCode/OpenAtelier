// 改盘上东西的命令（需求 0079）：就地新建文件、文件夹（名字里写 a/b/c.ts 中间的一起建）、改名、移到废纸篓、在访达中显示。
// 都经文件服务做；做完盘上的变化由监听推回来，树跟着变。删东西只有移到废纸篓（需求 0071）
import { FILE_SCENE } from './file-scene.ts';
import { failureOf } from './read-failure.ts';
import type { TreeCommands } from './tree-commands.ts';
import {
  createPartsOf,
  nameProblemOf,
  siblingsIn,
  type CreateEditing,
  type RenameEditing,
} from './tree-edit.ts';
import { DRAFT_KEY, isFolderEntry } from './tree-rows.ts';
import { folderTargetOf, parentPathOf, targetRow } from './tree-targets.ts';
import { selectOnly } from './tree-selection.ts';
import {
  selectedEntryPaths,
  relativeToFolder,
  withExpanded,
  withFailure,
  withRows,
  type FileTreeState,
} from './tree-state.ts';
import type { TreeStore } from './tree-store.ts';
import { withUndo } from './tree-undo.ts';
import { clipboardFailureOf, RemoteError, type Context, type HostId } from '@openatelier/sdk';

type EditCommandName =
  | 'beginCreate'
  | 'beginRename'
  | 'setEditingName'
  | 'commitEditing'
  | 'cancelEditing'
  | 'trashSelected'
  | 'revealInFileManager'
  | 'copyPaths'
  | 'dismissNotice';

/** 照名字框里的字一层层建：中间的段是文件夹（第一段是已有的文件夹就进去），最后一段照要建的种类。返回建出来的每一项的路径。 */
async function createParts(
  ctx: Context,
  editing: CreateEditing,
  place: { readonly hostId: HostId; readonly state: FileTreeState },
): Promise<string[]> {
  const parts = createPartsOf(editing.name);
  const existing = place.state.listings.get(editing.parentPath)?.entries ?? [];
  const created: string[] = [];
  let parent = editing.parentPath;
  for (const [index, name] of parts.entries()) {
    const isLast = index === parts.length - 1;
    const reused =
      index === 0 && !isLast
        ? existing.find((entry) => entry.name === name && isFolderEntry(entry))
        : undefined;
    if (reused !== undefined) {
      parent = reused.path;
      continue;
    }
    const request = { hostId: place.hostId, parent, name };
    const entry =
      isLast && !editing.isFolder
        ? await ctx.fs.call('createFile', request)
        : await ctx.fs.call('mkdir', request);
    created.push(entry.path);
    parent = entry.path;
  }
  return created;
}

async function commitCreate(
  ctx: Context,
  editing: CreateEditing,
  self: { readonly store: TreeStore; readonly state: FileTreeState; readonly hostId: HostId },
): Promise<void> {
  const { store, state, hostId } = self;
  try {
    const created = await createParts(ctx, editing, { hostId, state });
    const path = created.at(-1) ?? editing.parentPath;
    const expanded = new Set([...state.expanded, editing.parentPath, ...created.slice(0, -1)]);
    const current = store.current() ?? state;
    // 撤销新建是把建出来的最外层那一项移到废纸篓（a/b/c.ts 一起建的就是 a）
    const outermost = created[0] ?? path;
    store.commit(
      withRows({
        ...current,
        editing: null,
        expanded,
        selection: selectOnly(path),
        pendingReveal: path,
        undoStack: withUndo(current.undoStack, {
          kind: 'steps',
          steps: [{ kind: 'trash', path: outermost }],
        }),
      }),
    );
    if (!editing.isFolder) {
      const name = createPartsOf(editing.name).at(-1) ?? path;
      await ctx.open.request({ kind: FILE_SCENE, target: { hostId, path, name } });
    }
  } catch (error) {
    const current = store.current() ?? state;
    store.commit(
      withFailure(
        { ...current, editing: { ...editing, problem: 'failed' } },
        { action: 'create', failure: failureOf(error) },
      ),
    );
  }
}

async function commitRename(
  ctx: Context,
  editing: RenameEditing,
  self: { readonly store: TreeStore; readonly state: FileTreeState; readonly hostId: HostId },
): Promise<void> {
  const { store, state, hostId } = self;
  const name = editing.name.trim();
  if (name === editing.originalName) {
    store.commit(withRows({ ...state, editing: null }));
    return;
  }
  try {
    const moved = await ctx.fs.call('move', {
      hostId,
      source: editing.path,
      parent: editing.parentPath,
      name,
    });
    const current = store.current() ?? state;
    const undoStep = {
      kind: 'move',
      path: moved.path,
      parent: editing.parentPath,
      name: editing.originalName,
    } as const;
    const next = withRows({
      ...current,
      editing: null,
      selection: selectOnly(moved.path),
      pendingReveal: moved.path,
      undoStack: withUndo(current.undoStack, { kind: 'steps', steps: [undoStep] }),
    });
    store.commit(next);
    // 搜索结果是一次找出来的，不跟着盘上变；改了名重新找一遍
    store.search(next);
  } catch (error) {
    const current = store.current() ?? state;
    store.commit(
      withFailure(
        { ...current, editing: { ...editing, problem: 'failed' } },
        { action: 'rename', failure: failureOf(error) },
      ),
    );
  }
}

/** 开始起名字：新建时在上级下面多一行名字框，改名时那一行的名字变成名字框；两种都滚到名字框那一行。 */
function beginCommands(store: TreeStore): Pick<TreeCommands, 'beginCreate' | 'beginRename'> {
  return {
    beginCreate: ({ isFolder, near }, { getState }) => {
      const state = getState();
      if (state.folder === null || state.search !== null) {
        return {};
      }
      const parentPath = folderTargetOf(state, near, state.folder.path);
      const editing = { kind: 'create', parentPath, isFolder, name: '', problem: null } as const;
      const opened =
        parentPath === state.folder.path
          ? state
          : withExpanded(state, { path: parentPath, isExpanded: true });
      store.commit(withRows({ ...opened, editing, notice: null, pendingReveal: DRAFT_KEY }));
      return {};
    },
    beginRename: ({ path }, { getState }) => {
      const state = getState();
      const target = targetRow(state, path);
      if (state.folder === null || target === null) {
        return {};
      }
      const { row, index } = target;
      const parentPath = parentPathOf(state, index, state.folder.path);
      const editing = {
        kind: 'rename',
        path: row.key,
        originalName: row.entry.name,
        parentPath,
        isFolder: row.isFolder,
        name: row.entry.name,
        problem: null,
      } as const;
      store.commit(withRows({ ...state, editing, notice: null, pendingReveal: row.key }));
      return {};
    },
  };
}

/** 名字框里的事：打字时当场查名字能不能用，定下来时建或改，不要了就收起。 */
function editingCommands(
  ctx: Context,
  store: TreeStore,
): Pick<TreeCommands, 'setEditingName' | 'commitEditing' | 'cancelEditing'> {
  return {
    setEditingName: ({ name }, { getState, setState }) => {
      const state = getState();
      if (state.editing === null) {
        return {};
      }
      const typed = { ...state.editing, name };
      const problem = nameProblemOf(typed, siblingsIn(state.listings.get(typed.parentPath)));
      // 打字的时候名字还空着不算错，定下来时再说
      setState({ ...state, editing: { ...typed, problem: problem === 'empty' ? null : problem } });
      return {};
    },
    commitEditing: async ({ isLeaving }, { getState, setState }) => {
      const state = getState();
      const { editing, folder } = state;
      if (editing === null || folder === null) {
        return {};
      }
      const problem = nameProblemOf(editing, siblingsIn(state.listings.get(editing.parentPath)));
      // 点了别处时名字不能用就不要了（照 VS Code），名字框不留着没人管
      if (problem !== null && isLeaving === true) {
        store.commit(withRows({ ...state, editing: null }));
        return {};
      }
      if (problem !== null) {
        setState({ ...state, editing: { ...editing, problem } });
        return {};
      }
      const self = { store, state, hostId: folder.hostId };
      await (editing.kind === 'create'
        ? commitCreate(ctx, editing, self)
        : commitRename(ctx, editing, self));
      return {};
    },
    cancelEditing: (_input, { getState }) => {
      store.commit(withRows({ ...getState(), editing: null }));
      return {};
    },
  };
}

function fileCommands(
  ctx: Context,
  store: TreeStore,
): Pick<TreeCommands, 'trashSelected' | 'revealInFileManager' | 'dismissNotice'> {
  return {
    trashSelected: async (_input, self) => {
      const state = self.getState();
      const hostId = state.folder?.hostId;
      const paths = selectedEntryPaths(state);
      if (hostId === undefined) {
        return {};
      }
      let trashedCount = 0;
      try {
        for (const path of paths) {
          await ctx.fs.call('trash', { hostId, path });
          trashedCount += 1;
        }
      } catch (error) {
        self.setState(withFailure(self.getState(), { action: 'trash', failure: failureOf(error) }));
      }
      if (trashedCount > 0) {
        const current = self.getState();
        const entry = { kind: 'irreversible', reason: 'trash' } as const;
        self.setState({ ...current, undoStack: withUndo(current.undoStack, entry) });
      }
      store.search(self.getState());
      return {};
    },
    revealInFileManager: async ({ path }, self) => {
      const state = self.getState();
      const hostId = state.folder?.hostId;
      const target = targetRow(state, path);
      if (hostId === undefined || target === null) {
        return {};
      }
      try {
        await ctx.fs.call('reveal', { hostId, path: target.row.entry.path });
      } catch (error) {
        self.setState(
          withFailure(self.getState(), { action: 'reveal', failure: failureOf(error) }),
        );
      }
      return {};
    },
    dismissNotice: (_input, { getState, setState }) => {
      setState({ ...getState(), notice: null });
      return {};
    },
  };
}

const LINE_BREAK = '\n';

// 拷哪几项：右键的那一行在选中里就拷整个选中，不在就只拷这一行（照 VS Code）。右键没选中的行会先排一条选中它的命令，
// 拷贝不排队、可能跑在它前面，所以不能靠「这时已经选中了它」；没给行（快捷键）拷选中的
function copiedPathsOf(
  state: FileTreeState,
  input: { readonly form: 'absolute' | 'relative'; readonly path?: string | undefined },
): string[] {
  const { form, path } = input;
  const isWholeSelection = path === undefined || state.selection.selected.has(path);
  const paths = isWholeSelection ? selectedEntryPaths(state) : [path];
  return form === 'relative' ? paths.map((each) => relativeToFolder(state, each)) : paths;
}

// 拷贝路径（需求 0115）：写系统剪贴板要赶在用户这次点击、按键的激活还在时，所以第一个 await 就是它
function copyCommands(ctx: Context): Pick<TreeCommands, 'copyPaths'> {
  return {
    copyPaths: async (input, self) => {
      const paths = copiedPathsOf(self.getState(), input);
      if (paths.length === 0) {
        return {};
      }
      try {
        await ctx.clipboard.writeText(paths.join(LINE_BREAK));
      } catch (error) {
        if (!(error instanceof RemoteError)) {
          throw error;
        }
        const notice = { kind: 'copyFailed', failure: clipboardFailureOf(error) } as const;
        self.setState({ ...self.getState(), notice });
        return {};
      }
      const current = self.getState();
      if (current.notice?.kind === 'copyFailed') {
        self.setState({ ...current, notice: null });
      }
      return {};
    },
  };
}

/** 改盘上东西、拷贝路径的命令。 */
export function editCommands(ctx: Context, store: TreeStore): Pick<TreeCommands, EditCommandName> {
  return {
    ...beginCommands(store),
    ...editingCommands(ctx, store),
    ...fileCommands(ctx, store),
    ...copyCommands(ctx),
  };
}
