// 一张目录树卡里读文件夹、订变化、找文件、换上新状态的那部分
import {
  createCancellation,
  FS_FIND_MAX,
  type CommandContext,
  type Context,
  type FsFoundItem,
  type HostId,
  type StateDefinition,
  type StateUpdater,
  type z,
} from '@openatelier/sdk';
import { FolderReader } from './folder-reader.ts';
import { activeTreesOf } from './active-trees.ts';
import { FILE_SCENE } from './file-scene.ts';
import { isHostOnline } from './host-online.ts';
import { recentFilesState, recentFoldersState } from '../../shared/index.ts';
import { withOpened, withoutFolder } from './recent-folders.ts';
import { withOpenedIn } from './recent-files.ts';
import type { Listing } from './tree-rows.ts';
import { searchRowsOf, type TreeSearch } from './tree-search.ts';
import { selectOnly } from './tree-selection.ts';
import {
  visibleFolders,
  withFolder,
  withRows,
  withSearch,
  type FileTreeState,
  type TreeFolder,
} from './tree-state.ts';

const LOGGER_NAME = 'files';

/** 一张卡里读文件夹、订变化、换上新状态的那部分：每次换上新状态，都把看得见的展开着的文件夹订上、没读的去读。 */
export class TreeStore {
  private reader: FolderReader;
  private self: CommandContext<FileTreeState> | null = null;
  private readonly ctx: Context;
  private cancelSearch: (() => void) | null = null;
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
    // 别的卡打开了文件夹、在列表里去掉了一个，这张卡空着时列的跟着变
    self.signal.onCancel(this.ctx.state.watch(recentFoldersState, () => this.showRecents()));
    self.signal.onCancel(() => activeTreesOf().remove(this));
    this.showRecents();
    this.putActive(self.getState().folder);
    this.sync(self.getState());
  }

  /** 这张卡得到焦点了：⌘P 先搜它的文件夹（需求 0092）。 */
  touchActive(): void {
    activeTreesOf().touch(this);
  }

  /** 替 ⌘P 打开一个文件：记进最近打开的文件，在树里定位它，再由这张卡打开到看文件的卡。 */
  async openFound(found: FsFoundItem, placement: 'rule' | 'new-card'): Promise<void> {
    const folder = this.current()?.folder;
    if (folder === undefined || folder === null) {
      return;
    }
    const name = found.segments.at(-1)?.label ?? found.path;
    this.rememberFile(folder.path, found);
    this.reveal(found);
    await this.ctx.open.request({
      kind: FILE_SCENE,
      target: { hostId: folder.hostId, path: found.path, name },
      placement,
    });
  }

  // 在树里定位一项：退出搜索，展开它的上级，选中它、滚到眼前
  private reveal(found: FsFoundItem): void {
    const state = this.current();
    if (state === undefined) {
      return;
    }
    const ancestors = found.segments.slice(0, -1).map((segment) => segment.path);
    this.cancelSearch?.();
    this.commit(
      withRows({
        ...state,
        search: null,
        expanded: new Set([...state.expanded, ...ancestors]),
        selection: selectOnly(found.path),
        pendingReveal: found.path,
      }),
    );
  }

  // 文件夹名字读到了才登记：⌘P 的弹层顶上要写搜的是哪个文件夹
  private putActive(folder: TreeFolder | null): void {
    if (folder === null || folder.name === null) {
      activeTreesOf().remove(this);
      return;
    }
    activeTreesOf().put(this, {
      folder: { ...folder, name: folder.name },
      open: (found, placement) => this.openFound(found, placement),
    });
  }

  /**
   * 现在的状态；还没起来、卡已经关了时为 `undefined`。命令里等完后台再改状态时用它，不用等之前拿到的旧状态；
   * 在后台接着做的事（粘贴、撤销）拿到 `undefined` 就停下。
   */
  current(): FileTreeState | undefined {
    return this.self === null || this.self.signal.isCancelled ? undefined : this.self.getState();
  }

  /** 换上新状态，再按它订文件夹、读没读的；卡已经关了时什么都不做。 */
  commit(next: FileTreeState): void {
    if (this.self === null || this.self.signal.isCancelled) {
      return;
    }
    this.self.setState(next);
    this.sync(next);
  }

  /** 换一个文件夹：之前的读和订都丢掉。 */
  openFolder(folder: TreeFolder): void {
    this.reader.dispose();
    this.reader = this.newReader();
    this.commit({ ...withFolder(folder), recents: this.ctx.state.get(recentFoldersState) });
    this.putActive(folder);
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

  /**
   * 按搜索框里的字在整个文件夹里找（需求 0078）：新的盖过还没回来的上一次，回来时搜索框已经变了的不要。
   * 搜索框空着、没打开文件夹时什么都不做。
   */
  search(state: FileTreeState): void {
    this.cancelSearch?.();
    this.cancelSearch = null;
    const { search, folder } = state;
    if (search === null || search.query === '' || folder === null) {
      return;
    }
    const cancellation = createCancellation();
    this.cancelSearch = cancellation.cancel;
    const request = {
      hostId: folder.hostId,
      root: folder.path,
      query: search.query,
      isContiguous: search.isContiguous,
      limit: FS_FIND_MAX,
    };
    this.ctx.fs.call('findFiles', request, { signal: cancellation.signal }).then(
      (found) =>
        this.finishSearch(search, {
          phase: 'ready',
          isTruncated: found.isTruncated,
          rows: searchRowsOf(found.items),
        }),
      () => {
        // 被下一次盖掉的不用管；别的失败照实显示
        if (!cancellation.signal.isCancelled) {
          this.finishSearch(search, { phase: 'failed', isTruncated: false, rows: [] });
        }
      },
    );
  }

  private finishSearch(
    asked: TreeSearch,
    result: Pick<TreeSearch, 'phase' | 'isTruncated' | 'rows'>,
  ): void {
    const state = this.self?.getState();
    const current = state?.search;
    if (state === undefined || current === null || current === undefined) {
      return;
    }
    const isStillAsked =
      current.query === asked.query && current.isContiguous === asked.isContiguous;
    if (isStillAsked) {
      this.self?.setState(withSearch(state, { ...current, ...result }));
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

  /** 从「最近打开」里去掉一个文件夹；去不掉时那一项留着，能再点。 */
  forgetRecent(path: string): Promise<void> {
    return this.updateRecents(recentFoldersState, (current) => withoutFolder(current, path));
  }

  /** 在 `root` 这个文件夹里打开了一个文件：记进最近打开的文件（⌘P 空着时列它们）。 */
  rememberFile(root: string, file: FsFoundItem): void {
    void this.updateRecents(recentFilesState, (current) => withOpenedIn(current, { root, file }));
  }

  // 记最近打开是顺带的事：写不进去（没连上本机 host 这类）不打断用户，记一条日志。不像 copyPaths 那样把不是 RemoteError
  // 的编程错误照常抛出：没人等这个结果（打开文件夹、文件时 void 掉，× 的命令由视图 void 派发），抛出去只会变成没人接的
  // Promise 失败，记进日志反而看得到
  private async updateRecents<Schema extends z.ZodType>(
    definition: StateDefinition<Schema>,
    change: StateUpdater<Schema>,
  ): Promise<void> {
    try {
      await this.ctx.state.update(definition, change);
    } catch (error) {
      this.ctx.logger(LOGGER_NAME).warn(`状态 ${definition.name} 没记下`, error);
    }
  }

  private showRecents(): void {
    const state = this.current();
    if (state !== undefined) {
      this.self?.setState({ ...state, recents: this.ctx.state.get(recentFoldersState) });
    }
  }

  // 根文件夹在 host 上叫什么：树上面那一行和页签标题用它。第一次知道名字就是这个文件夹读出来了，记进「最近打开」
  // （恢复页签时名字已经存着，不再记一次）
  private rename(path: string, name: string): void {
    const state = this.self?.getState();
    const folder = state?.folder;
    if (state === undefined || folder?.path !== path || folder.name === name) {
      return;
    }
    this.self?.setState({ ...state, folder: { ...folder, name } });
    this.putActive({ ...folder, name });
    if (folder.name === null) {
      const opened = { path, name, openedAt: new Date().toISOString() };
      void this.updateRecents(recentFoldersState, (current) => withOpened(current, opened));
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
