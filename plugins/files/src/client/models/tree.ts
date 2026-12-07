import {
  defineModel,
  hostIdSchema,
  z,
  type CommandContext,
  type CommandImplementations,
  type CommandSpecs,
  type Context,
  type HostConnections,
  type HostId,
} from '@openatelier/sdk';
import { messages } from '../../../i18n/messages.ts';
import { FILE_SCENE } from './file-scene.ts';
import { FolderReader } from './folder-reader.ts';
import { isHostOnline } from './host-online.ts';
import type { EntryRow, Listing } from './tree-rows.ts';
import { clickSelection, moveSelection, selectOnly } from './tree-selection.ts';
import {
  NO_FOLDER_STATE,
  rowKeysOf,
  visibleFolders,
  withExpanded,
  withFolder,
  withRows,
  type FileTreeState,
  type TreeFolder,
} from './tree-state.ts';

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

const emptyInput = z.object({});
const emptyOutput = z.object({});
const pathSchema = z.string().min(1);
const placementSchema = z.enum(['rule', 'new-card']);

const TREE_COMMANDS = {
  openFolder: {
    input: z.object({ path: pathSchema.optional() }),
    output: emptyOutput,
    describe:
      '在这张卡里显示一个文件夹：给了路径就打开本机上的这个文件夹，没给就弹文件选择器选（取消就什么都不变）',
    visibility: 'public',
    risk: 'safe',
  },
  refresh: {
    input: emptyInput,
    output: emptyOutput,
    describe: '重读所有看得见的展开着的文件夹',
    visibility: 'public',
    risk: 'read',
  },
  collapseAll: {
    input: emptyInput,
    output: emptyOutput,
    describe: '收起所有文件夹',
    visibility: 'public',
    risk: 'safe',
  },
  setExpanded: {
    input: z.object({ path: pathSchema, isExpanded: z.boolean() }),
    output: emptyOutput,
    describe: '展开或收起一个文件夹',
    visibility: 'internal',
    risk: 'safe',
  },
  clickRow: {
    input: z.object({ path: pathSchema, isToggle: z.boolean(), isRange: z.boolean() }),
    output: emptyOutput,
    describe: '点了一行：只选它；按着 ⌘ 加选或去掉，按着 ⇧ 连选',
    visibility: 'internal',
    risk: 'safe',
  },
  openRow: {
    input: z.object({ path: pathSchema, placement: placementSchema }),
    output: emptyOutput,
    describe: '打开一行：文件打开到看文件的卡（new-card 时新开一张），文件夹展开或收起',
    visibility: 'internal',
    risk: 'safe',
  },
  openFocused: {
    input: z.object({ placement: placementSchema }),
    output: emptyOutput,
    describe: '打开键盘停着的那一行，跟 openRow 一样',
    visibility: 'internal',
    risk: 'safe',
  },
  moveFocusBy: {
    input: z.object({ offset: z.number().int(), isExtend: z.boolean() }),
    output: emptyOutput,
    describe: '键盘往上（负数）或往下走几行；isExtend（按着 ⇧）时连选',
    visibility: 'internal',
    risk: 'safe',
  },
  moveFocusTo: {
    input: z.object({ edge: z.enum(['first', 'last']), isExtend: z.boolean() }),
    output: emptyOutput,
    describe: '键盘走到第一行或最后一行',
    visibility: 'internal',
    risk: 'safe',
  },
  expandOrEnter: {
    input: emptyInput,
    output: emptyOutput,
    describe: '→：键盘停着的文件夹收起着就展开，已经展开就走到它的第一项',
    visibility: 'internal',
    risk: 'safe',
  },
  collapseOrLeave: {
    input: emptyInput,
    output: emptyOutput,
    describe: '←：键盘停着的文件夹展开着就收起，否则走到它的上一级',
    visibility: 'internal',
    risk: 'safe',
  },
} as const satisfies CommandSpecs;

type TreeCommands = CommandImplementations<FileTreeState, typeof TREE_COMMANDS>;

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

/** 一张卡里读文件夹、订变化、换上新状态的那部分：每次换上新状态，都把看得见的展开着的文件夹订上、没读的去读。 */
class TreeStore {
  private reader: FolderReader;
  private self: CommandContext<FileTreeState> | null = null;
  private readonly ctx: Context;
  private pending: {
    path: string;
    update: (listing: Listing | undefined) => Listing | undefined;
  }[] = [];

  constructor(ctx: Context) {
    this.ctx = ctx;
    this.reader = this.newReader();
  }

  start(self: CommandContext<FileTreeState>): void {
    this.self = self;
    self.signal.onCancel(() => this.reader.dispose());
    self.signal.onCancel(this.ctx.hosts.subscribe(() => this.retryWhenOnline()));
    this.sync(self.getState());
  }

  /** 换上新状态，再按它订文件夹、读没读的。 */
  commit(next: FileTreeState): void {
    this.self?.setState(next);
    this.sync(next);
  }

  /** 换一个文件夹：之前的读和订都丢掉。 */
  openFolder(folder: TreeFolder): void {
    this.reader.dispose();
    this.reader = this.newReader();
    this.commit(withFolder(folder));
  }

  /** 重读看得见的展开着的文件夹。 */
  refresh(state: FileTreeState): void {
    if (state.folder === null) {
      return;
    }
    const { hostId } = state.folder;
    for (const path of visibleFolders(state)) {
      this.reader.read({ hostId, path });
    }
  }

  private newReader(): FolderReader {
    return new FolderReader(this.ctx.fs, {
      current: (path) => this.self?.getState().listings.get(path),
      change: (path, update) => this.queue(path, update),
      named: (path, name) => this.rename(path, name),
    });
  }

  // 一批推送、几页读到的东西攒到这一轮事件处理完再一起换上，只重拍一次行
  private queue(path: string, update: (listing: Listing | undefined) => Listing | undefined): void {
    const isFirst = this.pending.length === 0;
    this.pending.push({ path, update });
    if (isFirst) {
      void Promise.resolve().then(() => this.flush());
    }
  }

  // 根文件夹在 host 上叫什么：树上面那一行和页签标题用它
  private rename(path: string, name: string): void {
    const state = this.self?.getState();
    const folder = state?.folder;
    if (state !== undefined && folder?.path === path && folder.name !== name) {
      this.self?.setState({ ...state, folder: { ...folder, name } });
    }
  }

  private flush(): void {
    const self = this.self;
    const changes = this.pending;
    this.pending = [];
    if (self === null || changes.length === 0) {
      return;
    }
    const state = self.getState();
    const listings = new Map(state.listings);
    for (const { path, update } of changes) {
      const next = update(listings.get(path));
      if (next !== undefined) {
        listings.set(path, next);
      }
    }
    this.commit(withRows({ ...state, listings }));
  }

  // 连上了（刷新页面后、断线重连后）：没读的去读，连不上时读失败的重读
  private retryWhenOnline(): void {
    const state = this.self?.getState();
    const hostId = state === undefined ? null : this.onlineHostOf(state);
    if (state === undefined || hostId === null) {
      return;
    }
    for (const path of visibleFolders(state)) {
      const isOfflineFailure = state.listings.get(path)?.failure === 'offline';
      if (isOfflineFailure && !this.reader.isReading(path)) {
        this.reader.read({ hostId, path });
      }
    }
    this.sync(state);
  }

  // 打开的文件夹所在的那台 host，在线时才有
  private onlineHostOf(state: FileTreeState): HostId | null {
    const hostId = state.folder?.hostId;
    if (hostId === undefined || !isHostOnline(this.ctx.hosts, hostId)) {
      return null;
    }
    return hostId;
  }

  private sync(state: FileTreeState): void {
    if (state.folder === null) {
      this.reader.watchOnly([]);
      return;
    }
    const { hostId } = state.folder;
    const folders = visibleFolders(state);
    // 先订再读：中间的变化不会漏。订阅自己等 host 连上；读要等它在线，不然马上回「连不上」
    this.reader.watchOnly(folders.map((path) => ({ hostId, path })));
    if (!isHostOnline(this.ctx.hosts, hostId)) {
      return;
    }
    for (const path of folders) {
      const listing = state.listings.get(path);
      const needsRead = listing === undefined || listing.isStale;
      if (needsRead && !this.reader.isReading(path)) {
        this.reader.read({ hostId, path });
      }
    }
  }
}

/** 打开一行：文件打开到看文件的卡，文件夹展开或收起。 */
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
  if (row.isFolder) {
    store.commit(withExpanded(state, { path: row.key, isExpanded: !row.isExpanded }));
    return;
  }
  if (state.folder === null) {
    return;
  }
  const fileTarget = { hostId: state.folder.hostId, path: row.entry.path, name: row.entry.name };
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
): Pick<TreeCommands, 'openFolder' | 'refresh' | 'collapseAll' | 'setExpanded'> {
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
      setState({ ...state, selection: moveSelection(state.selection, rowKeysOf(state), move) });
      return {};
    },
    moveFocusTo: ({ edge, isExtend }, { getState, setState }) => {
      const state = getState();
      const move = { index: edge === 'first' ? 0 : state.rows.length - 1, isExtend };
      setState({ ...state, selection: moveSelection(state.selection, rowKeysOf(state), move) });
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
        setState({ ...state, selection: selectOnly(child.key) });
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
        setState({ ...state, selection: selectOnly(parent.key) });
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
      },
    };
  },
});
