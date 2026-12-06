import {
  RemoteError,
  type CommandContext,
  type Context,
  type FsEntry,
  type HostId,
  type pickOptionsSchema,
  type z,
} from '@openatelier/sdk';
import { checkFolderName } from './new-folder-name.ts';
import { DirectoryLoader, LOCATING, type Listing, type ListSink } from './picker-loader.ts';
import type { PickerMemory, PickerPreferences } from './picker-memory.ts';
import { PickerRowMaker, type PickerRow, type PickerTarget } from './picker-rows.ts';
import {
  clickItem,
  EMPTY_SELECTION,
  moveFocus,
  type ItemClick,
  type FocusMove,
  type Selection,
  type SelectionScope,
} from './selection.ts';

/** 选择器模型的参数：`ctx.filePicker.pick` 的入参校验后的样子。 */
export type PickerParams = z.output<typeof pickOptionsSchema>;

/**
 * 选择器的状态。`rows` 是排好、筛好、标好能不能点的当前目录，`target` 是按主按钮会交出去什么；这两样都由其余几项算出来，
 * 每次变化时一起换掉。`back`、`forward` 是返回、前进能去的目录，最近的在 `back` 末尾、`forward` 开头。
 */
export interface PickerState extends PickerPreferences {
  readonly options: PickerParams;
  readonly hostId: HostId;
  readonly listing: Listing;
  readonly back: readonly string[];
  readonly forward: readonly string[];
  readonly selection: Selection;
  readonly query: string;
  readonly rows: readonly PickerRow[];
  readonly target: PickerTarget;
}

type PickerContext = CommandContext<PickerState>;
type StateChange = Partial<Omit<PickerState, 'rows' | 'target'>>;
type FolderOutcome =
  | { readonly status: 'created'; readonly path: string }
  | {
      readonly status: 'rejected';
      readonly reason: 'not-allowed' | 'not-ready' | 'empty' | 'invalid-character' | 'taken';
    };

function isListed(listing: Listing): boolean {
  return listing.status === 'partial' || listing.status === 'complete';
}

/** 现在这个目录能不能当「什么都没选时交出去的那个」：第一页到了才算定下来，读失败的算读不了。 */
function directoryOf(listing: Listing): { path: string; name: string } | null {
  const isSettled = isListed(listing) || listing.status === 'failed';
  if (listing.path === null || !isSettled) {
    return null;
  }
  return { path: listing.path, name: listing.segments.at(-1)?.label ?? listing.path };
}

/**
 * 一个开着的选择器背后的东西：读目录的、算行的、记忆，以及每条命令的实现。命令都很快返回，读目录在后台进行，
 * 进展经命令拿到的上下文写回状态（跟 `start` 的 `self` 是同一个），实例销毁时一起停下。
 */
export class PickerSession {
  private readonly ctx: Context;
  private readonly params: PickerParams;
  private readonly memory: PickerMemory;
  private readonly loader: DirectoryLoader;
  private readonly rowMaker: PickerRowMaker;

  constructor(deps: {
    readonly ctx: Context;
    readonly params: PickerParams;
    readonly memory: PickerMemory;
  }) {
    const { ctx, params } = deps;
    this.ctx = ctx;
    this.params = params;
    this.memory = deps.memory;
    this.loader = new DirectoryLoader({
      fs: ctx.fs,
      logError: (message, error) => ctx.logger('file-picker').error(message, error),
    });
    // 只用第一个筛选，换筛选是界面那条线的事；选目录时不看筛选
    this.rowMaker = new PickerRowMaker({
      mode: params.mode,
      extensions: params.filters?.[0]?.extensions ?? [],
      disabled: params.disabled ?? [],
    });
  }

  initialState(): PickerState {
    return this.refresh({
      ...this.memory.preferences(),
      options: this.params,
      hostId: this.params.hostId,
      listing: LOCATING,
      back: [],
      forward: [],
      selection: EMPTY_SELECTION,
      query: '',
      rows: [],
      target: { paths: [], isCurrentDirectory: false },
    });
  }

  /** 改状态里的几项，重算行和主按钮。 */
  update(context: PickerContext, change: StateChange): void {
    context.setState(this.refresh({ ...context.getState(), ...change }));
  }

  /** 改看法、排序、显示隐藏文件：全局记一份，下次打开照这个来。 */
  setPreference(context: PickerContext, change: Partial<PickerPreferences>): void {
    this.memory.updatePreferences(change);
    this.update(context, change);
  }

  enter(path: string, context: PickerContext): void {
    const { back, listing } = context.getState();
    const current = listing.path;
    this.navigate(context, path, {
      back: current === null ? back : [...back, current],
      forward: [],
    });
  }

  goUp(context: PickerContext): void {
    const { parent } = context.getState().listing;
    if (parent !== null) {
      this.enter(parent, context);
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

  switchHost(hostId: HostId, context: PickerContext): { status: 'switched' | 'locked' } {
    if (this.params.lockHost === true) {
      return { status: 'locked' };
    }
    this.update(context, { hostId, back: [], forward: [], selection: EMPTY_SELECTION, query: '' });
    this.start(context);
    return { status: 'switched' };
  }

  async createFolder(typed: string, context: PickerContext): Promise<FolderOutcome> {
    if (this.params.allowCreateFolder !== true) {
      return { status: 'rejected', reason: 'not-allowed' };
    }
    const { listing, hostId } = context.getState();
    if (listing.path === null || !isListed(listing)) {
      return { status: 'rejected', reason: 'not-ready' };
    }
    const check = checkFolderName(
      typed,
      listing.entries.map((entry) => entry.name),
    );
    if (check.kind !== 'ok') {
      return { status: 'rejected', reason: check.kind };
    }
    let created: FsEntry;
    try {
      created = await this.ctx.fs.call('mkdir', { hostId, parent: listing.path, name: check.name });
    } catch (error) {
      // 大小写不同的重名由后台建的时候报（0028），跟界面挡下的重名一样处理
      if (error instanceof RemoteError && error.code === 'CONFLICT') {
        return { status: 'rejected', reason: 'taken' };
      }
      throw error;
    }
    this.addCreatedFolder(context, { parent: listing.path, entry: created });
    return { status: 'created', path: created.path };
  }

  confirm(context: PickerContext): { status: 'confirmed' | 'blocked' } {
    const { target, hostId, listing } = context.getState();
    if (target.blocker !== undefined) {
      return { status: 'blocked' };
    }
    const { rememberKey } = this.params;
    if (rememberKey !== undefined && listing.path !== null) {
      this.memory.rememberDirectory({ hostId, rememberKey }, listing.path);
    }
    this.ctx.overlays.resolve({ hostId, paths: [...target.paths] });
    return { status: 'confirmed' };
  }

  cancel(): void {
    this.ctx.overlays.cancel();
  }

  private refresh(state: PickerState): PickerState {
    const { hostId, listing, selection, query } = state;
    const view = { order: state.order, shouldShowHidden: state.shouldShowHidden };
    return {
      ...state,
      rows: this.rowMaker.rowsOf({ hostId, entries: listing.entries, view, query }),
      target: this.rowMaker.targetOf({
        hostId,
        entries: listing.entries,
        selection,
        directory: directoryOf(listing),
        isDirectoryReadable: listing.status !== 'failed',
      }),
    };
  }

  private scopeOf(state: PickerState): SelectionScope {
    const entriesByPath = new Map(state.rows.map((row) => [row.entry.path, row.entry]));
    return {
      order: state.rows.map((row) => row.entry.path),
      isMultiple: this.params.mode === 'files',
      canPick: (path) => {
        const entry = entriesByPath.get(path);
        return entry !== undefined && this.rowMaker.isPickable(entry, state.hostId);
      },
    };
  }

  private navigate(
    context: PickerContext,
    path: string,
    history: { readonly back: readonly string[]; readonly forward: readonly string[] },
  ): void {
    this.update(context, { ...history, selection: EMPTY_SELECTION, query: '' });
    this.load(path, context);
  }

  /**
   * 实例建好、换电脑时从哪开始读：这种用法在这台上次停的目录 → 调用方给的 `startPath`（只对它给的那台）→ 主目录。
   */
  start(context: PickerContext): void {
    const { hostId } = context.getState();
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
    const sink = this.sinkOf(context);
    // 问主目录和读目录都不会悬着报错：失败写进状态（listing.failure）
    void this.loader
      .locateHome(hostId, sink)
      .then((home) =>
        this.loader.load({ hostId, path: home, order: context.getState().order }, sink),
      )
      .catch((error: unknown) => this.loader.reportLocateFailure(error, sink));
  }

  private load(path: string, context: PickerContext): void {
    const { hostId, order } = context.getState();
    // load 自己把失败写进状态，不会失败
    void this.loader.load({ hostId, path, order }, this.sinkOf(context));
  }

  private sinkOf(context: PickerContext): ListSink {
    return {
      signal: context.signal,
      onUpdate: (listing) => this.update(context, { listing }),
    };
  }

  private addCreatedFolder(
    context: PickerContext,
    created: { readonly parent: string; readonly entry: FsEntry },
  ): void {
    const state = context.getState();
    if (state.listing.path !== created.parent) {
      return;
    }
    const listing = { ...state.listing, entries: [...state.listing.entries, created.entry] };
    const withFolder = this.refresh({ ...state, listing, query: '' });
    const selection = clickItem(
      EMPTY_SELECTION,
      { id: created.entry.path, gesture: 'single' },
      this.scopeOf(withFolder),
    );
    context.setState(this.refresh({ ...withFolder, selection }));
  }
}
