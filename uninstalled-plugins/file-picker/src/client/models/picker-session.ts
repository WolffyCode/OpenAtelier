import {
  type CommandContext,
  type Context,
  type FsEntry,
  type FsPlaces,
  type HostConnectionInfo,
  type HostId,
  type pickOptionsSchema,
  type z,
} from '@openatelier/sdk';
import type { PickerPreferences, RecentDirectory } from '../../shared/index.ts';
import { EntryIcons, NO_ICONS, type IconTable, type ShownIcons } from './entry-icons.ts';
import { pathsInside, withExpandedRows } from './expanded-rows.ts';
import {
  FileOperations,
  type FileChange,
  type OperationHost,
  type PickerBusy,
} from './file-operations.ts';
import { LatestOnly } from './latest-only.ts';
import { findTypeAheadMatch, typeAhead, type TypeAhead } from './name-match.ts';
import { completePathInput, isPathInput } from './path-input.ts';
import {
  ancestorPaths,
  nextColumnRoot,
  pickerColumns,
  type PickerColumn,
} from './picker-columns.ts';
import type { PickerClipboard, PickerClipboardSlot } from './picker-clipboard.ts';
import {
  DirectoryLoader,
  isListed,
  LOCATING,
  type Listing,
  type ListSink,
} from './picker-loader.ts';
import { createPickerMemory, type PickerMemory } from './picker-memory.ts';
import { isFolder, PickerRowMaker, type PickerRow, type PickerTarget } from './picker-rows.ts';
import {
  clickItem,
  EMPTY_SELECTION,
  moveFocus,
  selectOnly,
  type FocusMove,
  type ItemClick,
  type Selection,
  type SelectionScope,
} from './selection.ts';
import {
  destinationOf,
  lookUpPath,
  pathContextOf,
  type LookupCall,
  type PathLookup,
  type Suggestions,
} from './picker-search.ts';
import { SideListings, type SideListingMap } from './side-listings.ts';

/** 选择器模型的参数：`ctx.filePicker.pick` 的入参校验后的样子。 */
export type PickerParams = z.output<typeof pickOptionsSchema>;

/** 左栏「电脑」里的一台：本机在前，连不上的写明。 */
export interface PickerHost {
  readonly hostId: HostId;
  readonly isLocal: boolean;
  readonly isReachable: boolean;
}

/** 左栏点了一个标签时内容区列的东西（需求 0060）：在读、读到了（多出 500 项的写明截断了）、读不到。 */
export type TaggedView =
  | { readonly tag: string; readonly status: 'loading' }
  | {
      readonly tag: string;
      readonly status: 'done';
      readonly entries: readonly FsEntry[];
      readonly isTruncated: boolean;
    }
  | { readonly tag: string; readonly status: 'failed' };

/**
 * 选择器的状态。`rows` 是排好、筛好、标好能不能点的当前目录（列表里展开的文件夹里面的行也接在里面），`columns` 是分栏的每一列
 * （不是分栏时是空的），`target` 是按主按钮会交出去什么；这三样都由其余几项算出来，每次变化时一起换掉。`back`、`forward`
 * 是返回、前进能去的目录，最近的在 `back` 末尾、`forward` 开头。`sideListings` 是当前目录之外读着的目录（分栏左边的上级、
 * 选中的文件夹那一列、列表里展开的文件夹）。`filterIndex` 是用着调用方给的第几个筛选，`null` 是所有文件。
 * `suggestions` 是搜索框里问后台的「其他位置」，`pathLookup` 是打的是路径时看到的样子；不在用时是 `null`。
 * `clipboard` 是选择器的剪贴板，`conflict` 是粘贴时重名、等用户答怎么办的那一项，`busy` 是正在做的文件操作（需求 0047）。
 * `places` 是后台给的左栏（个人收藏、位置、标签和常用目录的路径），还没到是 `null`；`tagged` 是左栏点了的标签和带它的项，
 * 不看标签时是 `null`。`icons` 是问到的每一项的真实图标（需求 0070）。
 */
export interface PickerState extends PickerPreferences {
  readonly options: PickerParams;
  readonly hostId: HostId;
  readonly hosts: readonly PickerHost[];
  readonly places: FsPlaces | null;
  readonly recents: readonly RecentDirectory[];
  readonly listing: Listing;
  readonly sideListings: SideListingMap;
  readonly back: readonly string[];
  readonly forward: readonly string[];
  readonly selection: Selection;
  readonly query: string;
  readonly suggestions: Suggestions | null;
  readonly pathLookup: PathLookup | null;
  readonly typeAhead: TypeAhead | null;
  readonly filterIndex: number | null;
  readonly expanded: readonly string[];
  readonly columnRoot: string | null;
  readonly rows: readonly PickerRow[];
  readonly columns: readonly PickerColumn[];
  readonly target: PickerTarget;
  readonly clipboard: PickerClipboard | null;
  readonly conflict: { readonly name: string } | null;
  readonly busy: PickerBusy | null;
  readonly tagged: TaggedView | null;
  readonly icons: IconTable;
}

/** 选择器的命令拿到的上下文。 */
export type PickerContext = CommandContext<PickerState>;
/** 能直接改的那几项状态；行、分栏、主按钮是算出来的。 */
export type StateChange = Partial<Omit<PickerState, 'rows' | 'columns' | 'target'>>;
/** 去哪个常用位置：主目录、桌面、文稿、下载。 */
export type PlaceKind = keyof FsPlaces['known'];
type PlacesOutcome = { readonly places: FsPlaces } | { readonly error: unknown };

const NO_COLUMNS: readonly PickerColumn[] = [];
const ALL_FILES = 'all';

/** 现在这个目录能不能当「什么都没选时交出去的那个」：第一页到了才算定下来，读失败的算读不了。 */
function directoryOf(listing: Listing): RecentDirectory | null {
  const isSettled = isListed(listing) || listing.status === 'failed';
  if (listing.path === null || !isSettled) {
    return null;
  }
  return { path: listing.path, name: listing.segments.at(-1)?.label ?? listing.path };
}

// 后台另给这几个目录的路径，跟左栏的个人收藏里有没有它无关（用户可能在访达里把它拿掉了）
function placeOf(places: FsPlaces | null, kind: PlaceKind): string | undefined {
  return places?.known[kind] ?? undefined;
}

/** 选中的项里去掉 `removed` 这几个；一个都没去掉就原样。 */
function withoutRemoved(selection: Selection, removed: ReadonlySet<string>): Selection {
  const kept = [...selection.selected].filter((path) => !removed.has(path));
  if (kept.length === selection.selected.size) {
    return selection;
  }
  const last = kept.at(-1);
  return last === undefined ? EMPTY_SELECTION : { ...selectOnly(last), selected: new Set(kept) };
}

// 本机在前，其余照登记的先后；还没连上过（没有 hostId）的不列
function hostsOf(connections: readonly HostConnectionInfo[]): PickerHost[] {
  const hosts = connections.flatMap((connection) =>
    connection.hostId === null
      ? []
      : [
          {
            hostId: connection.hostId,
            isLocal: connection.isLocal,
            isReachable: connection.state === 'online',
          },
        ],
  );
  return hosts.toSorted((left, right) => Number(right.isLocal) - Number(left.isLocal));
}

/**
 * 一个开着的选择器背后的东西：读目录的、算行的、记忆，以及每条命令的实现。命令都很快返回，读目录在后台进行，
 * 进展经命令拿到的上下文写回状态（跟 `start` 的 `self` 是同一个），实例销毁时一起停下。
 */
export class PickerSession implements OperationHost {
  /** 动盘上东西的命令（新建、改名、粘贴、删除……）。 */
  readonly files: FileOperations;
  private readonly ctx: Context;
  private readonly params: PickerParams;
  private readonly memory: PickerMemory;
  private readonly clipboard: PickerClipboardSlot;
  private readonly loader: DirectoryLoader;
  private readonly rowMakers = new Map<number | typeof ALL_FILES, PickerRowMaker>();
  private readonly suggestCalls = new LatestOnly();
  private readonly lookupCalls = new LatestOnly();
  private readonly taggedCalls = new LatestOnly();
  // 分栏里进了一个还没读完的目录：读到第一页时选中它的第一项（访达也这样）
  private selectFirstIn: string | null = null;
  private side: SideListings | undefined;
  private icons: EntryIcons | undefined;

  constructor(deps: {
    readonly ctx: Context;
    readonly params: PickerParams;
    readonly clipboard: PickerClipboardSlot;
  }) {
    this.ctx = deps.ctx;
    this.params = deps.params;
    this.clipboard = deps.clipboard;
    this.memory = createPickerMemory({ state: this.ctx.state, warn: this.logWarning });
    this.loader = new DirectoryLoader({ fs: this.ctx.fs, logError: this.logError });
    this.files = new FileOperations({
      fs: this.ctx.fs,
      clipboard: this.clipboard,
      host: this,
      logError: this.logError,
    });
  }

  initialState(): PickerState {
    return this.refresh({
      ...this.memory.preferences(),
      options: this.params,
      hostId: this.params.hostId,
      hosts: [],
      places: null,
      recents: this.memory.recentDirectories(this.params.hostId),
      listing: LOCATING,
      sideListings: {},
      back: [],
      forward: [],
      selection: EMPTY_SELECTION,
      query: '',
      suggestions: null,
      pathLookup: null,
      typeAhead: null,
      filterIndex: (this.params.filters?.length ?? 0) > 0 ? 0 : null,
      expanded: [],
      columnRoot: null,
      rows: [],
      columns: NO_COLUMNS,
      target: { paths: [], isCurrentDirectory: false },
      clipboard: this.clipboard.current,
      conflict: null,
      busy: null,
      tagged: null,
      icons: NO_ICONS,
    });
  }

  /**
   * 实例建好时接上：读别的目录的进展写回 `self`，记忆里最近选过的目录和看法变了时跟着换，到 host 的连接有变化时更新左栏的
   * 电脑。实例销毁时一起停下。
   */
  attach(self: PickerContext): void {
    this.side = new SideListings({
      fs: this.ctx.fs,
      logError: this.logError,
      instanceSignal: self.signal,
      onChange: (sideListings) => this.update(self, { sideListings }),
    });
    this.icons = new EntryIcons({
      fs: this.ctx.fs,
      logError: this.logError,
      instanceSignal: self.signal,
      onChange: (icons) => this.update(self, { icons }),
    });
    // 本机 host 的值刚到、别的窗口改了：左栏和看法跟着换；正在看的目录不动（起始目录只在打开时定）
    this.memory.watch(() => {
      const recents = this.memory.recentDirectories(self.getState().hostId);
      this.update(self, { ...this.memory.preferences(), recents });
    });
    const hosts = this.ctx.get('hosts');
    if (hosts === undefined) {
      return;
    }
    const refreshHosts = (): void => this.update(self, { hosts: hostsOf(hosts.list()) });
    refreshHosts();
    self.signal.onCancel(hosts.subscribe(refreshHosts));
  }

  /** 改状态里的几项，重算行、分栏和主按钮；再按新的状态定下还要读哪些别的目录。 */
  update(context: PickerContext, change: StateChange): void {
    const next = this.refresh({ ...context.getState(), ...change });
    context.setState(next);
    this.side?.sync({ hostId: next.hostId, paths: this.sideNeeds(next), order: next.order });
  }

  /** 改看法、排序、显示隐藏文件：全局记一份，下次打开照这个来。 */
  setPreference(context: PickerContext, change: Partial<PickerPreferences>): void {
    this.memory.updatePreferences(change);
    this.update(context, change);
  }

  /** 进一个目录，`select` 给了时顺带选中里面的这一项。 */
  enter(path: string, context: PickerContext, select?: string): void {
    const { back, listing } = context.getState();
    const current = listing.path;
    this.navigate(context, path, {
      back: current === null ? back : [...back, current],
      forward: [],
      select,
    });
  }

  /** 到上一级，选中刚才那个目录（访达也这样）。 */
  goUp(context: PickerContext): void {
    const { parent, path } = context.getState().listing;
    if (parent !== null) {
      this.enter(parent, context, path ?? undefined);
    }
  }

  /** 去一个常用位置；这台电脑上没有的不动。 */
  goToPlace(kind: PlaceKind, context: PickerContext): void {
    const path = placeOf(context.getState().places, kind);
    if (path !== undefined) {
      this.enter(path, context);
    }
  }

  goBack(context: PickerContext): void {
    const { back, forward, listing } = context.getState();
    const previous = back.at(-1);
    if (previous === undefined) {
      return;
    }
    const current = listing.path;
    this.navigate(context, previous, {
      back: back.slice(0, -1),
      forward: current === null ? forward : [current, ...forward],
    });
  }

  goForward(context: PickerContext): void {
    const { back, forward, listing } = context.getState();
    const [next, ...rest] = forward;
    if (next === undefined) {
      return;
    }
    const current = listing.path;
    this.navigate(context, next, {
      back: current === null ? back : [...back, current],
      forward: rest,
    });
  }

  /** 重读当前目录；连主目录都没问到时从头来。 */
  reload(context: PickerContext): void {
    const { path } = context.getState().listing;
    if (path === null) {
      this.start(context);
      return;
    }
    this.load(path, context);
  }

  click(click: ItemClick, context: PickerContext): void {
    const state = context.getState();
    const row = state.rows.find((each) => each.entry.path === click.id);
    if (row?.canClick !== true) {
      return;
    }
    this.update(context, { selection: clickItem(state.selection, click, this.scopeOf(state)) });
  }

  moveFocus(move: FocusMove, context: PickerContext): void {
    const state = context.getState();
    this.update(context, { selection: moveFocus(state.selection, move, this.scopeOf(state)) });
  }

  clearSelection(context: PickerContext): void {
    this.update(context, { selection: EMPTY_SELECTION });
  }

  /** 直接打字：跳到第一个以拼出来的字开头、点得中的项；找不到不动。`at` 是打字的时刻，由视图给（模型不碰钟）。 */
  typeAhead(
    keystroke: { readonly key: string; readonly at: number },
    context: PickerContext,
  ): void {
    const state = context.getState();
    const typed = typeAhead(state.typeAhead ?? undefined, keystroke);
    const clickable = state.rows.filter((row) => row.canClick);
    const match =
      clickable[
        findTypeAheadMatch(
          clickable.map((row) => row.entry.name),
          typed.typed,
        )
      ];
    this.update(context, {
      typeAhead: typed,
      ...(match === undefined ? {} : { selection: selectOnly(match.entry.path) }),
    });
  }

  /** 打开焦点所在的项：目录进去，能交出去的文件就交出去（双击、`⌘↓`、选文件时的 `↩`）。 */
  open(context: PickerContext): void {
    const state = context.getState();
    const row = state.rows.find((each) => each.entry.path === state.selection.focus);
    if (row?.canClick !== true) {
      return;
    }
    if (isFolder(row.entry)) {
      this.enter(row.entry.path, context);
      return;
    }
    this.confirm(context);
  }

  /** 换筛选：`index` 是调用方给的第几个，`null` 是所有文件；不在范围里的不理。 */
  setFilter(index: number | null, context: PickerContext): void {
    const count = this.params.filters?.length ?? 0;
    const isKnown = index === null || (Number.isInteger(index) && index >= 0 && index < count);
    if (isKnown) {
      this.update(context, { filterIndex: index });
    }
  }

  /** 列表里展开、收起一个文件夹；收起时里面展开着的一起收起。 */
  setExpanded(
    change: { readonly path: string; readonly isExpanded: boolean },
    context: PickerContext,
  ): void {
    const { expanded, rows } = context.getState();
    const others = expanded.filter((path) => path !== change.path);
    if (change.isExpanded) {
      this.update(context, { expanded: [...others, change.path] });
      return;
    }
    const inside = new Set(pathsInside(rows, change.path));
    this.update(context, { expanded: others.filter((path) => !inside.has(path)) });
  }

  /** `→`：展开焦点所在的文件夹。 */
  expand(context: PickerContext): void {
    const state = context.getState();
    const row = this.focusedRow(state);
    if (
      row === undefined ||
      !this.isOpenableFolder(row) ||
      state.expanded.includes(row.entry.path)
    ) {
      return;
    }
    this.setExpanded({ path: row.entry.path, isExpanded: true }, context);
  }

  /** `←`：焦点所在的文件夹展开着就收起，不然回到它所在的那个展开的文件夹那一行。 */
  collapse(context: PickerContext): void {
    const state = context.getState();
    const row = this.focusedRow(state);
    if (row === undefined) {
      return;
    }
    if (state.expanded.includes(row.entry.path)) {
      this.setExpanded({ path: row.entry.path, isExpanded: false }, context);
      return;
    }
    if (row.container !== undefined) {
      this.update(context, { selection: selectOnly(row.container) });
    }
  }

  /** 分栏的 `→`：进选中的文件夹那一列，选中它的第一项（读好了的话）。 */
  enterColumn(context: PickerContext): void {
    const state = context.getState();
    const folder = this.chosenFolderOf(state);
    if (folder === null) {
      return;
    }
    const column = state.columns.at(-1);
    const first = column?.path === folder ? column.rows.find((row) => row.canClick) : undefined;
    this.enter(folder, context, first?.entry.path);
    if (first === undefined) {
      this.selectFirstIn = folder;
      this.selectFirstIfWaiting(context);
    }
  }

  /** 问后台「这台电脑上其他位置」里名字像 `input` 的目录；空的、像路径的不问。后发的取消先发的，命令马上返回。 */
  suggest(input: string, context: PickerContext): void {
    const query = input.trim();
    if (query === '' || isPathInput(query)) {
      this.suggestCalls.stop();
      this.update(context, { suggestions: null });
      return;
    }
    const signal = this.suggestCalls.next(context.signal);
    this.update(context, { suggestions: { input, status: 'loading', items: [] } });
    const { hostId } = context.getState();
    void this.ctx.fs
      .call('suggest', { hostId, input: query, kinds: ['dir'] }, { signal })
      .then(
        ({ items }) => ({ input, status: 'done', items }) as const,
        // 问不到「其他位置」只是少一段结果，状态里写明，不打断选择
        () => ({ input, status: 'failed', items: [] }) as const,
      )
      .then((suggestions) => {
        if (!signal.isCancelled) {
          this.update(context, { suggestions });
        }
      });
  }

  /** 左栏点一个标签：内容区换成带它的项，清掉过滤词。后点的取消先点的，命令马上返回。 */
  showTag(tag: string, context: PickerContext): void {
    const signal = this.taggedCalls.next(context.signal);
    this.update(context, { tagged: { tag, status: 'loading' }, query: '' });
    const { hostId } = context.getState();
    void this.ctx.fs
      .call('tagged', { hostId, tag }, { signal })
      .then(
        ({ entries, isTruncated }): TaggedView => ({ tag, status: 'done', entries, isTruncated }),
        (error: unknown): TaggedView => {
          // 读不到只是这一下没列出来，状态里写明，用户再点一次重试
          if (!signal.isCancelled) {
            this.logError(`读不到带标签「${tag}」的项`, error);
          }
          return { tag, status: 'failed' };
        },
      )
      .then((tagged) => {
        if (!signal.isCancelled) {
          this.update(context, { tagged });
        }
      });
  }

  /** 一处视图报上它此刻画着的项，缺图标的问后台（需求 0070）。命令马上返回。 */
  showIcons(shown: ShownIcons, context: PickerContext): void {
    this.icons?.show(context.getState().hostId, shown);
  }

  /** 从标签的列表回到当前目录。 */
  leaveTag(context: PickerContext): void {
    this.taggedCalls.stop();
    this.update(context, { tagged: null });
  }

  /** 看打的路径：在不在、上一级里能补全的目录；不是路径时清掉。后发的取消先发的，命令马上返回。 */
  lookUpPath(input: string, context: PickerContext): void {
    if (!isPathInput(input.trim())) {
      this.lookupCalls.stop();
      this.update(context, { pathLookup: null });
      return;
    }
    const call = this.lookupCall(context);
    this.update(context, {
      pathLookup: { input, target: input, status: 'loading', kind: null, children: [] },
    });
    void lookUpPath(input, { call, paths: pathContextOf(context.getState().places) }).then(
      (pathLookup) => {
        if (!call.signal.isCancelled) {
          this.update(context, { pathLookup });
        }
      },
    );
  }

  /** Tab：照 0028 补全打的路径，补好的字写进搜索框，再看一遍补好的路径。 */
  async completePath(input: string, context: PickerContext): Promise<{ text: string }> {
    const known = context.getState().pathLookup;
    const paths = pathContextOf(context.getState().places);
    const lookup =
      known?.input === input && known.status === 'done'
        ? known
        : await lookUpPath(input, { call: this.lookupCall(context), paths });
    const names = lookup.children.map((child) => child.name);
    const text = completePathInput(input, names, paths?.style ?? 'posix');
    this.update(context, { query: text });
    this.lookUpPath(text, context);
    return { text };
  }

  /** `↩` 前往打的路径：目录进去，文件进它所在的目录并选中它；不在时不动。 */
  async goToPath(
    input: string,
    context: PickerContext,
  ): Promise<{ status: 'entered' | 'not-found' }> {
    const destination = await destinationOf(input, {
      call: this.lookupCall(context),
      paths: pathContextOf(context.getState().places),
    });
    if (destination === null) {
      return { status: 'not-found' };
    }
    this.enter(destination.directory, context, destination.select);
    return { status: 'entered' };
  }

  switchHost(hostId: HostId, context: PickerContext): { status: 'switched' | 'locked' } {
    if (this.params.lockHost === true) {
      return { status: 'locked' };
    }
    this.side?.clear();
    this.taggedCalls.stop();
    this.icons?.reset();
    this.update(context, {
      hostId,
      back: [],
      forward: [],
      selection: EMPTY_SELECTION,
      tagged: null,
      query: '',
      expanded: [],
      columnRoot: null,
    });
    this.start(context);
    return { status: 'switched' };
  }

  /**
   * 一个目录里多了、少了几项（新建、改名、粘贴、删掉以后）：少掉的不再选着；是读完了的当前目录就地改，还在读的重读一遍
   * （读到一半的页里没有新来的项）；是旁边读着的目录（列表里展开的、分栏的别的列）就丢掉重读。
   */
  applyFileChange(context: PickerContext, change: FileChange): void {
    const state = context.getState();
    const added = change.added ?? [];
    const selection = withoutRemoved(state.selection, new Set(change.removed));
    if (change.directory !== state.listing.path) {
      this.side?.drop(change.directory);
      this.update(context, { selection, sideListings: this.side?.snapshot() ?? {} });
      return;
    }
    if (state.listing.status !== 'complete') {
      this.update(context, { selection });
      this.load(change.directory, context);
      return;
    }
    const replaced = new Set([...(change.removed ?? []), ...added.map((entry) => entry.path)]);
    const kept = state.listing.entries.filter((entry) => !replaced.has(entry.path));
    this.update(context, {
      selection,
      listing: { ...state.listing, entries: [...kept, ...added] },
    });
  }

  /** 选中这几项里显示着、点得中的（不能多选时只选最后一项）；一项都没有就不动。 */
  select(context: PickerContext, paths: readonly string[]): void {
    const wanted = new Set(paths);
    const clickable = context
      .getState()
      .rows.filter((row) => wanted.has(row.entry.path) && row.canClick)
      .map((row) => row.entry.path);
    const last = clickable.at(-1);
    if (last === undefined) {
      return;
    }
    const selected = this.params.mode === 'files' ? clickable : [last];
    this.update(context, { selection: { ...selectOnly(last), selected: new Set(selected) } });
  }

  confirm(context: PickerContext): { status: 'confirmed' | 'blocked' } {
    const state = context.getState();
    const { target, hostId, listing } = state;
    if (target.blocker !== undefined) {
      return { status: 'blocked' };
    }
    const { rememberKey } = this.params;
    if (rememberKey !== undefined && listing.path !== null) {
      this.memory.rememberDirectory({ hostId, rememberKey }, listing.path);
    }
    const recent = this.recentOf(state);
    if (recent !== null) {
      this.memory.rememberRecent(hostId, recent);
    }
    this.ctx.overlays.resolve({ hostId, paths: [...target.paths] });
    return { status: 'confirmed' };
  }

  cancel(): void {
    this.ctx.overlays.cancel();
  }

  /**
   * 实例建好、换电脑时从哪开始读：这种用法在这台上次停的目录 → 调用方给的 `startPath`（只对它给的那台）→ 主目录。
   * 常用位置同时去问，左栏要用。
   */
  start(context: PickerContext): void {
    const { hostId } = context.getState();
    this.update(context, { places: null, recents: this.memory.recentDirectories(hostId) });
    const placesAsked = this.askPlaces(hostId, context);
    const { rememberKey, startPath } = this.params;
    const remembered =
      rememberKey === undefined ? undefined : this.memory.lastDirectory({ hostId, rememberKey });
    const callerStart = hostId === this.params.hostId ? startPath : undefined;
    const known = remembered ?? callerStart;
    if (known !== undefined) {
      this.load(known, context);
      return;
    }
    this.update(context, { listing: LOCATING });
    // 问主目录和读目录都不会悬着报错：失败写进状态（listing.failure）
    void placesAsked.then((outcome) => this.enterHome(outcome, context));
  }

  private lookupCall(context: PickerContext): LookupCall {
    return {
      fs: this.ctx.fs,
      hostId: context.getState().hostId,
      signal: this.lookupCalls.next(context.signal),
    };
  }

  private readonly logError = (message: string, error: unknown): void => {
    this.ctx.logger('file-picker').error(message, error);
  };

  private readonly logWarning = (message: string, error: unknown): void => {
    this.ctx.logger('file-picker').warn(message, error);
  };

  private async askPlaces(hostId: HostId, context: PickerContext): Promise<PlacesOutcome> {
    try {
      const places = await this.ctx.fs.call('places', { hostId }, { signal: context.signal });
      if (context.getState().hostId === hostId) {
        this.update(context, { places });
      }
      return { places };
    } catch (error) {
      // 左栏的常用位置没了只是少几项；要靠它找主目录时，错误交给 enterHome 写进状态
      return { error };
    }
  }

  private enterHome(outcome: PlacesOutcome, context: PickerContext): Promise<void> | undefined {
    const sink = this.sinkOf(context);
    // 问的这段时间里用户已经去了别处，就不再进主目录
    if (context.getState().listing.status !== 'locating') {
      return undefined;
    }
    if ('error' in outcome) {
      this.loader.reportLocateFailure(outcome.error, sink);
      return undefined;
    }
    const { hostId, order } = context.getState();
    return this.loader.load({ hostId, path: outcome.places.known.home, order }, sink);
  }

  private rowMakerFor(filterIndex: number | null): PickerRowMaker {
    const key = filterIndex ?? ALL_FILES;
    let rowMaker = this.rowMakers.get(key);
    if (rowMaker === undefined) {
      const filter = filterIndex === null ? undefined : this.params.filters?.[filterIndex];
      rowMaker = new PickerRowMaker({
        mode: this.params.mode,
        extensions: filter?.extensions ?? [],
        disabled: this.params.disabled ?? [],
      });
      this.rowMakers.set(key, rowMaker);
    }
    return rowMaker;
  }

  private refresh(state: PickerState): PickerState {
    const { hostId, listing, selection, query, sideListings } = state;
    const rowMaker = this.rowMakerFor(state.filterIndex);
    const view = { order: state.order, shouldShowHidden: state.shouldShowHidden };
    const rowsOf = (entries: readonly FsEntry[]): readonly PickerRow[] =>
      rowMaker.rowsOf({ hostId, entries, view, query: '' });
    const currentRows = rowMaker.rowsOf({ hostId, entries: listing.entries, view, query });
    const isExpanding = state.view === 'list' && query === '' && state.expanded.length > 0;
    const rows = isExpanding
      ? withExpandedRows(currentRows, {
          expanded: new Set(state.expanded),
          childRowsOf: (path) => {
            const child = sideListings[path];
            return child === undefined ? undefined : rowsOf(child.entries);
          },
        })
      : currentRows;
    const root = nextColumnRoot(state.columnRoot, listing);
    const withRows = { ...state, rows, columnRoot: root };
    const columns =
      state.view === 'columns'
        ? pickerColumns({
            listing,
            currentRows,
            root,
            chosenFolder: this.chosenFolderOf(withRows),
            side: sideListings,
            rowsOf,
          })
        : NO_COLUMNS;
    const target = rowMaker.targetOf({
      hostId,
      entries: isExpanding ? rows.map((row) => row.entry) : listing.entries,
      selection,
      directory: directoryOf(listing),
      isDirectoryReadable: listing.status !== 'failed',
    });
    return { ...withRows, columns, target };
  }

  /** 当前目录之外还要读哪些目录：列表里展开着、看得见的文件夹；分栏左边的上级和选中的文件夹。 */
  private sideNeeds(state: PickerState): readonly string[] {
    if (state.view === 'list') {
      const expanded = new Set(state.expanded);
      return state.rows.flatMap((row) => (expanded.has(row.entry.path) ? [row.entry.path] : []));
    }
    if (state.view !== 'columns') {
      return [];
    }
    const chosen = this.chosenFolderOf(state);
    const ancestors = ancestorPaths(state.columnRoot, state.listing);
    return chosen === null ? ancestors : [...ancestors, chosen];
  }

  private focusedRow(state: Pick<PickerState, 'selection' | 'rows'>): PickerRow | undefined {
    return state.rows.find((row) => row.entry.path === state.selection.focus);
  }

  private isOpenableFolder(row: PickerRow): boolean {
    return row.canClick && isFolder(row.entry) && row.entry.readable;
  }

  /** 分栏里右边要多一列的那个文件夹：只选中了一项、它是读得了的文件夹。 */
  private chosenFolderOf(state: Pick<PickerState, 'selection' | 'rows'>): string | null {
    if (state.selection.selected.size !== 1) {
      return null;
    }
    const row = this.focusedRow(state);
    return row !== undefined && this.isOpenableFolder(row) ? row.entry.path : null;
  }

  /** 选好以后记进最近使用的目录：选目录时是交出去的那个，选文件时是文件所在的目录。 */
  private recentOf(state: PickerState): RecentDirectory | null {
    const { target, listing } = state;
    const [picked] = target.paths;
    if (this.params.mode !== 'directory' || target.isCurrentDirectory || picked === undefined) {
      return directoryOf(listing);
    }
    const row = state.rows.find((each) => each.entry.path === picked);
    return row === undefined ? null : { path: picked, name: row.entry.name };
  }

  private scopeOf(state: PickerState): SelectionScope {
    const entriesByPath = new Map(state.rows.map((row) => [row.entry.path, row.entry]));
    const rowMaker = this.rowMakerFor(state.filterIndex);
    return {
      order: state.rows.map((row) => row.entry.path),
      isMultiple: this.params.mode === 'files',
      canPick: (path) => {
        const entry = entriesByPath.get(path);
        return entry !== undefined && rowMaker.isPickable(entry, state.hostId);
      },
    };
  }

  /**
   * 换到 `path` 这个目录：清掉过滤词、展开、按字母跳拼到一半的字、标签的列表，`select` 给了时选中它。已经读好的（分栏左边的上级、
   * 右边那一列）直接拿来用，不再读一遍；原来的当前目录读完了的留着，可能还是分栏左边的一列。
   */
  private navigate(
    context: PickerContext,
    path: string,
    history: {
      readonly back: readonly string[];
      readonly forward: readonly string[];
      readonly select?: string | undefined;
    },
  ): void {
    const state = context.getState();
    this.selectFirstIn = null;
    this.taggedCalls.stop();
    const cached = this.side?.take(path);
    this.side?.adopt(state.listing);
    const change: StateChange = {
      back: history.back,
      forward: history.forward,
      selection: history.select === undefined ? EMPTY_SELECTION : selectOnly(history.select),
      query: '',
      suggestions: null,
      pathLookup: null,
      expanded: [],
      typeAhead: null,
      tagged: null,
      sideListings: this.side?.snapshot() ?? {},
    };
    if (cached !== undefined) {
      this.loader.stop();
      this.update(context, { ...change, listing: cached });
      return;
    }
    this.update(context, change);
    // 从当前目录点进去的，上一级就是当前目录：读失败时还能「回上一级」
    const isChild = state.listing.entries.some((entry) => entry.path === path);
    this.load(path, context, isChild ? state.listing.path : null);
  }

  private load(path: string, context: PickerContext, parent: string | null = null): void {
    const { hostId, order } = context.getState();
    // load 自己把失败写进状态，不会失败
    void this.loader.load({ hostId, path, order, parent }, this.sinkOf(context));
  }

  private sinkOf(context: PickerContext): ListSink {
    return {
      signal: context.signal,
      onUpdate: (listing) => {
        this.update(context, { listing });
        this.selectFirstIfWaiting(context);
      },
    };
  }

  /** 等着选第一项的那个目录读到了：还没选中别的，就选中第一个点得中的。 */
  private selectFirstIfWaiting(context: PickerContext): void {
    const state = context.getState();
    if (this.selectFirstIn === null || state.listing.path !== this.selectFirstIn) {
      return;
    }
    if (!isListed(state.listing)) {
      return;
    }
    this.selectFirstIn = null;
    const first = state.rows.find((row) => row.canClick);
    if (state.selection.selected.size === 0 && first !== undefined) {
      this.update(context, { selection: selectOnly(first.entry.path) });
    }
  }
}
