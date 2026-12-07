// ⌘P 按名字快速打开文件（需求 0090，效果稿照 VS Code）：在最近用的那张目录树卡打开的文件夹里找；空着时列最近打开的文件，
// 有字时最近打开过的排最前，别的照 host 文件清单的好坏（fs.findFiles，名字驼峰模糊匹配，写了 / 就对路径）。
// 选中了交回这一项和怎么打开，打开、在树里定位由插件做
import {
  createCancellation,
  defineModel,
  fsFoundItemSchema,
  hostIdSchema,
  z,
  type CancelSignal,
  type CommandContext,
  type Context,
  type FsFoundItem,
} from '@openatelier/sdk';

// 最多列这么多：一屏看得完，再多就该多打几个字
const QUICK_OPEN_LIMIT = 50;
const FILE_KINDS: ['file'] = ['file'];

const folderSchema = z.object({ hostId: hostIdSchema, path: z.string().min(1), name: z.string() });

/** 打开 ⌘P 时给的：搜哪个文件夹（一张目录树卡都没打开文件夹时为 `null`）、这个文件夹里最近打开的文件。 */
export const quickOpenParamsSchema = z.object({
  folder: folderSchema.nullable(),
  recentFiles: z.array(fsFoundItemSchema),
});

/** 选中了哪一项、在看文件的卡里打开（`rule`）还是在新卡片中打开。 */
export const quickOpenResultSchema = z.object({
  item: fsFoundItemSchema,
  placement: z.enum(['rule', 'new-card']),
});

/** 列表里的一项：找到的文件，和它是不是最近打开过的。 */
export type QuickItem = FsFoundItem & { readonly isRecent: boolean };

/** ⌘P 弹层的状态。 */
export interface QuickOpenState {
  readonly folder: z.output<typeof folderSchema> | null;
  readonly query: string;
  /** `idle` 是空着（列最近打开的）；`searching` 在等这次查询回来；`ready` 查到了；`failed` 查失败了。 */
  readonly phase: 'idle' | 'searching' | 'ready' | 'failed';
  readonly items: readonly QuickItem[];
  readonly isTruncated: boolean;
  /** 列表里亮着的那一项；↩ 打开它。 */
  readonly hot: number;
}

/** 有字时怎么排：最近打开过的排最前（照最近打开的先后），别的照 host 给的好坏。 */
export function rankedItems(
  found: readonly FsFoundItem[],
  recentFiles: readonly FsFoundItem[],
): QuickItem[] {
  const recentOrder = new Map(recentFiles.map((file, index) => [file.path, index]));
  const recent = found
    .filter((item) => recentOrder.has(item.path))
    .toSorted(
      (left, right) => (recentOrder.get(left.path) ?? 0) - (recentOrder.get(right.path) ?? 0),
    );
  const others = found.filter((item) => !recentOrder.has(item.path));
  return [
    ...recent.map((item) => ({ ...item, isRecent: true })),
    ...others.map((item) => ({ ...item, isRecent: false })),
  ];
}

const emptyOutput = z.object({});
const placementSchema = z.enum(['rule', 'new-card']);

const QUICK_OPEN_COMMANDS = {
  setQuery: {
    input: z.object({ query: z.string() }),
    output: emptyOutput,
    describe: '搜索框里的字变了：空着列最近打开的文件，有字就在文件夹里按名字找',
    visibility: 'internal',
    risk: 'read',
  },
  moveHot: {
    input: z.object({ offset: z.number().int() }),
    output: emptyOutput,
    describe: '亮着的那一项往下（正数）或往上挪几项，到头了从另一头接着',
    visibility: 'internal',
    risk: 'safe',
  },
  setHot: {
    input: z.object({ index: z.number().int().nonnegative() }),
    output: emptyOutput,
    describe: '让第 index 项亮着（鼠标移到它上面）',
    visibility: 'internal',
    risk: 'safe',
  },
  choose: {
    input: z.object({
      placement: placementSchema,
      index: z.number().int().nonnegative().optional(),
    }),
    output: emptyOutput,
    describe: '打开第 index 项（没给就是亮着的那一项）：交回它和怎么打开，关掉弹层',
    visibility: 'internal',
    risk: 'safe',
  },
} as const;

type QuickOpenParams = z.output<typeof quickOpenParamsSchema>;
type Found = Pick<QuickOpenState, 'phase' | 'items' | 'isTruncated'>;

async function findInFolder(
  ctx: Context,
  ask: { readonly folder: NonNullable<QuickOpenState['folder']>; readonly query: string },
  signal: CancelSignal,
): Promise<Found> {
  const { folder, query } = ask;
  const request = {
    hostId: folder.hostId,
    root: folder.path,
    query,
    kinds: FILE_KINDS,
    limit: QUICK_OPEN_LIMIT,
  };
  try {
    const found = await ctx.fs.call('findFiles', request, { signal });
    const items = found.items.map((item) => ({ ...item, isRecent: false }));
    return { phase: 'ready', items, isTruncated: found.isTruncated };
  } catch {
    // 被下一次查询盖掉的由调用方丢掉；别的失败照实显示「找的时候出错了」
    return { phase: 'failed', items: [], isTruncated: false };
  }
}

/** 一个开着的 ⌘P：打字就找（新打的字盖过还没回来的那一次），↑↓ 挪亮着的那一项，选中了交回结果。 */
class QuickOpenSession {
  private readonly ctx: Context;
  private readonly params: QuickOpenParams;
  private self: CommandContext<QuickOpenState> | null = null;
  private cancelLast: (() => void) | null = null;

  constructor(ctx: Context, params: QuickOpenParams) {
    this.ctx = ctx;
    this.params = params;
  }

  initialState(): QuickOpenState {
    return {
      folder: this.params.folder,
      query: '',
      phase: 'idle',
      items: this.recentItems(),
      isTruncated: false,
      hot: 0,
    };
  }

  start(self: CommandContext<QuickOpenState>): void {
    this.self = self;
    self.signal.onCancel(() => this.cancelLast?.());
  }

  setQuery(query: string, self: CommandContext<QuickOpenState>): void {
    this.cancelLast?.();
    this.cancelLast = null;
    const state = self.getState();
    const asked = query.trim();
    if (asked === '' || state.folder === null) {
      self.setState({ ...this.initialState(), folder: state.folder, query });
      return;
    }
    // 结果回来之前接着显示上一次的，打一个字列表不会闪
    self.setState({ ...state, query, phase: 'searching' });
    const cancellation = createCancellation();
    this.cancelLast = cancellation.cancel;
    void findInFolder(this.ctx, { folder: state.folder, query: asked }, cancellation.signal).then(
      (found) => this.showFound(query, found, cancellation.signal),
    );
  }

  choose(
    input: {
      readonly placement: z.output<typeof placementSchema>;
      readonly index?: number | undefined;
    },
    self: CommandContext<QuickOpenState>,
  ): void {
    const state = self.getState();
    const chosen = state.items[input.index ?? state.hot];
    if (chosen === undefined) {
      return;
    }
    const { isRecent: _isRecent, ...item } = chosen;
    this.ctx.overlays.resolve({ item, placement: input.placement });
  }

  private recentItems(): QuickItem[] {
    return this.params.recentFiles.map((item) => ({ ...item, isRecent: true }));
  }

  private showFound(query: string, found: Found, signal: CancelSignal): void {
    const state = this.self?.getState();
    if (state === undefined || signal.isCancelled || state.query !== query) {
      return;
    }
    const items = rankedItems(found.items, this.params.recentFiles);
    this.self?.setState({ ...state, ...found, items, hot: 0 });
  }
}

// 到头了从另一头接着；空着时停在 0
function wrappedHot(state: QuickOpenState, offset: number): number {
  const count = state.items.length;
  return count === 0 ? 0 : (((state.hot + offset) % count) + count) % count;
}

/** ⌘P 弹层的模型。 */
export const quickOpenModel = defineModel({
  type: 'openatelier.files/quick-open',
  params: quickOpenParamsSchema,
  commands: QUICK_OPEN_COMMANDS,
  create(ctx: Context, params: QuickOpenParams) {
    const session = new QuickOpenSession(ctx, params);
    return {
      state: session.initialState(),
      start: (self: CommandContext<QuickOpenState>) => session.start(self),
      commands: {
        setQuery: ({ query }, self) => {
          session.setQuery(query, self);
          return {};
        },
        moveHot: ({ offset }, { getState, setState }) => {
          const state = getState();
          setState({ ...state, hot: wrappedHot(state, offset) });
          return {};
        },
        setHot: ({ index }, { getState, setState }) => {
          const state = getState();
          if (index < state.items.length) {
            setState({ ...state, hot: index });
          }
          return {};
        },
        choose: (input, self) => {
          session.choose(input, self);
          return {};
        },
      },
    };
  },
});
