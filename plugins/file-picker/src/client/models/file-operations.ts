// 选择器动盘上东西的那一半（需求 0047）：新建、改名、剪贴板和粘贴、制作副本、移到废纸篓、立即删除、在访达中显示。
// 都经文件服务做（0046），做完把目录里多了、少了哪几项交给选择器的另一半去改状态
import {
  RemoteError,
  type FsConflictPolicy,
  type FsEntry,
  type fsContract,
  type ServiceProxy,
} from '@openatelier/sdk';
import { checkEntryName } from './entry-name.ts';
import {
  pasteModeOf,
  pasteStepOf,
  type FileItem,
  type PasteMode,
  type PickerClipboard,
} from './picker-clipboard.ts';
import { isListed } from './picker-loader.ts';
import type { PickerMemory } from './picker-memory.ts';
import { isFolder } from './picker-rows.ts';
import type { PickerContext, PickerState, StateChange } from './picker-session.ts';

/** 没做成的原因：不在了、没权限、不许这样动（系统要用的目录、放进它自己里面）、那台电脑做不了、别的错。 */
export type OperationFailure =
  'not-found' | 'permission-denied' | 'invalid' | 'unavailable' | 'failed';

/** 正在做的、可能要等一会儿的事；这时候别的文件操作不接。 */
export type PickerBusy = 'copying' | 'moving' | 'trashing' | 'removing';

/** 新建、改名的结果：做好了（这一项现在的路径）、名字没变、名字不能用、没做成，或者现在不接。 */
export type NameOutcome =
  | { readonly status: 'done'; readonly path: string }
  | { readonly status: 'unchanged' }
  | { readonly status: 'rejected'; readonly reason: 'empty' | 'invalid-character' | 'taken' }
  | { readonly status: 'failed'; readonly reason: OperationFailure }
  | { readonly status: 'skipped' };

/**
 * 对几项一起做的事（粘贴、制作副本、删除）的结果：做好了几项；停下来等用户答重名怎么办；做到 `name` 这一项没做成；
 * 或者现在不接（没东西可做、正忙着）。
 */
export type BatchOutcome =
  | { readonly status: 'done'; readonly count: number }
  | { readonly status: 'conflict' }
  | { readonly status: 'failed'; readonly reason: OperationFailure; readonly name: string }
  | { readonly status: 'skipped' };

/** 一个目录里多了、少了哪几项。`added` 里跟原来同路径的是换掉。 */
export interface FileChange {
  readonly directory: string;
  readonly added?: readonly FsEntry[];
  readonly removed?: readonly string[];
}

/** 选择器管状态的那一半给这边用的：改状态、把目录的变化反映出来、选中做好的项。 */
export interface OperationHost {
  update(context: PickerContext, change: StateChange): void;
  applyFileChange(context: PickerContext, change: FileChange): void;
  select(context: PickerContext, paths: readonly string[]): void;
}

interface JobStep {
  readonly item: FileItem;
  readonly directory: string;
}

/** 一次粘贴或制作副本：一项一项做，重名时停在那一项等用户答。`done` 是做好的那些项现在的路径。 */
interface PlaceJob {
  readonly mode: PasteMode;
  readonly copyWord: string;
  readonly isFromClipboard: boolean;
  readonly steps: readonly JobStep[];
  nextStep: number;
  readonly done: string[];
}

type JobPlan = Omit<PlaceJob, 'nextStep' | 'done'>;

const SKIPPED = { status: 'skipped' } as const;
const FAILURE_BY_CODE: Readonly<Partial<Record<RemoteError['code'], OperationFailure>>> = {
  NOT_FOUND: 'not-found',
  PERMISSION_DENIED: 'permission-denied',
  INVALID_INPUT: 'invalid',
  UNAVAILABLE: 'unavailable',
};

function isConflict(error: unknown): boolean {
  return error instanceof RemoteError && error.code === 'CONFLICT';
}

/** 这几个路径在显示着的行里各是哪一项；不在的不算。展开出来的行在它所在的那个文件夹里。 */
function itemsOf(state: PickerState, paths: readonly string[]): FileItem[] {
  const directory = state.listing.path;
  if (directory === null) {
    return [];
  }
  const wanted = new Set(paths);
  return state.rows.flatMap((row) => {
    if (!wanted.has(row.entry.path)) {
      return [];
    }
    const { path, name } = row.entry;
    return [{ path, name, parent: row.container ?? directory, isFolder: isFolder(row.entry) }];
  });
}

function namesIn(state: PickerState, directory: string): readonly string[] {
  const listing = directory === state.listing.path ? state.listing : state.sideListings[directory];
  return (listing?.entries ?? []).map((entry) => entry.name);
}

/** 剪贴板里的东西现在能不能贴到当前目录：有东西、是这台电脑上的、当前目录读出来了。 */
export function canPaste(
  state: Pick<PickerState, 'clipboard' | 'hostId' | 'listing'>,
): state is typeof state & { readonly clipboard: PickerClipboard } {
  return state.clipboard?.hostId === state.hostId && isListed(state.listing);
}

/**
 * 一个开着的选择器动盘上东西的命令。每条命令做完才返回，结果写在返回值里（界面拿来提示）；要等用户答的重名写进状态
 * （`conflict`），答了以后接着做。实例销毁以后（取消信号）不再碰状态。
 */
export class FileOperations {
  private readonly fs: ServiceProxy<typeof fsContract>;
  private readonly memory: PickerMemory;
  private readonly host: OperationHost;
  private readonly logError: (message: string, error: unknown) => void;
  private job: PlaceJob | null = null;

  constructor(deps: {
    readonly fs: ServiceProxy<typeof fsContract>;
    readonly memory: PickerMemory;
    readonly host: OperationHost;
    readonly logError: (message: string, error: unknown) => void;
  }) {
    this.fs = deps.fs;
    this.memory = deps.memory;
    this.host = deps.host;
    this.logError = deps.logError;
  }

  /** 在当前目录里新建文件夹或者空文件，选中它；名字不能用、重名时不建。 */
  async createItem(
    input: { readonly kind: 'folder' | 'file'; readonly name: string },
    context: PickerContext,
  ): Promise<NameOutcome> {
    const state = context.getState();
    const directory = state.listing.path;
    if (directory === null || !isListed(state.listing) || state.busy !== null) {
      return SKIPPED;
    }
    const check = checkEntryName(input.name, namesIn(state, directory));
    if (check.kind !== 'ok') {
      return { status: 'rejected', reason: check.kind };
    }
    const request = { hostId: state.hostId, parent: directory, name: check.name };
    const options = { signal: context.signal };
    return this.settleNamed(context, { directory }, () =>
      input.kind === 'folder'
        ? this.fs.call('mkdir', request, options)
        : this.fs.call('createFile', request, options),
    );
  }

  /** 给显示着的一项改名，改好还选着它；没变、空的不发请求，重名、名字不能用时不改。 */
  async rename(
    input: { readonly path: string; readonly name: string },
    context: PickerContext,
  ): Promise<NameOutcome> {
    const state = context.getState();
    const [item] = itemsOf(state, [input.path]);
    if (item === undefined || state.busy !== null) {
      return SKIPPED;
    }
    const typed = input.name.trim();
    if (typed === '' || typed === item.name) {
      return { status: 'unchanged' };
    }
    const otherNames = namesIn(state, item.parent).filter((name) => name !== item.name);
    const check = checkEntryName(typed, otherNames);
    if (check.kind !== 'ok') {
      return { status: 'rejected', reason: check.kind };
    }
    const request = { hostId: state.hostId, source: item.path, parent: item.parent };
    return this.settleNamed(context, { directory: item.parent, removed: [item.path] }, () =>
      this.fs.call('move', { ...request, name: check.name }, { signal: context.signal }),
    );
  }

  /** 把显示着的这几项记进剪贴板（拷贝或者剪切），换掉原来记的。 */
  copyItems(
    input: { readonly paths: readonly string[]; readonly mode: PickerClipboard['mode'] },
    context: PickerContext,
  ): void {
    const state = context.getState();
    const items = itemsOf(state, input.paths);
    if (items.length === 0) {
      return;
    }
    const clipboard: PickerClipboard = { hostId: state.hostId, mode: input.mode, items };
    this.memory.setClipboard(clipboard);
    this.host.update(context, { clipboard });
  }

  /** 把剪贴板里的贴到当前目录：拷贝的拷一份、剪切的挪过来，`shouldMove` 时都挪。 */
  paste(
    input: { readonly shouldMove: boolean; readonly copyWord: string },
    context: PickerContext,
  ): Promise<BatchOutcome> {
    const state = context.getState();
    const directory = state.listing.path;
    if (!canPaste(state) || directory === null || !this.isFree(state)) {
      return Promise.resolve(SKIPPED);
    }
    return this.startJob(context, {
      mode: pasteModeOf(state.clipboard, input.shouldMove),
      copyWord: input.copyWord,
      isFromClipboard: true,
      steps: state.clipboard.items.map((item) => ({ item, directory })),
    });
  }

  /** 给显示着的这几项各在它自己的目录里拷一份，叫「名字 副本」。 */
  duplicate(
    input: { readonly paths: readonly string[]; readonly copyWord: string },
    context: PickerContext,
  ): Promise<BatchOutcome> {
    const state = context.getState();
    const items = itemsOf(state, input.paths);
    if (items.length === 0 || !this.isFree(state)) {
      return Promise.resolve(SKIPPED);
    }
    return this.startJob(context, {
      mode: 'copy',
      copyWord: input.copyWord,
      isFromClipboard: false,
      steps: items.map((item) => ({ item, directory: item.parent })),
    });
  }

  /** 用户答了重名怎么办：保留两者、替换就照这个做完这一项再接着做后面的，停止就到此为止。 */
  resolveConflict(
    choice: Extract<FsConflictPolicy, 'keepBoth' | 'replace'> | 'stop',
    context: PickerContext,
  ): Promise<BatchOutcome> {
    if (this.job === null || context.getState().conflict === null) {
      return Promise.resolve(SKIPPED);
    }
    if (choice === 'stop') {
      return Promise.resolve(this.finishJob(context));
    }
    return this.runJob(context, choice);
  }

  /** 把显示着的这几项移到废纸篓（`trash`）或者直接删掉（`remove`），一项没做成就停下。 */
  async discard(
    input: { readonly paths: readonly string[]; readonly mode: 'trash' | 'remove' },
    context: PickerContext,
  ): Promise<BatchOutcome> {
    const state = context.getState();
    const items = itemsOf(state, input.paths);
    if (items.length === 0 || !this.isFree(state)) {
      return SKIPPED;
    }
    this.host.update(context, { busy: input.mode === 'trash' ? 'trashing' : 'removing' });
    let count = 0;
    let outcome: BatchOutcome | undefined;
    for (const item of items) {
      outcome = await this.discardOne(context, { item, mode: input.mode });
      if (outcome !== undefined) {
        break;
      }
      count += 1;
    }
    if (context.signal.isCancelled) {
      return SKIPPED;
    }
    this.host.update(context, { busy: null });
    return outcome ?? { status: 'done', count };
  }

  /** 让后台在它那台电脑的文件管理器里显示这一项。 */
  async reveal(path: string, context: PickerContext): Promise<BatchOutcome> {
    const { hostId } = context.getState();
    try {
      await this.fs.call('reveal', { hostId, path }, { signal: context.signal });
    } catch (error) {
      return { status: 'failed', reason: this.failureOf(error), name: path };
    }
    return { status: 'done', count: 1 };
  }

  private isFree(state: PickerState): boolean {
    return state.busy === null && state.conflict === null;
  }

  // 后台说不出原因的错（不是文件服务声明的那几种）记下来，照「没做成」告诉用户
  private failureOf(error: unknown): OperationFailure {
    if (!(error instanceof RemoteError)) {
      this.logError('选择器动盘上的东西时出错了', error);
      return 'failed';
    }
    return FAILURE_BY_CODE[error.code] ?? 'failed';
  }

  /** 新建、改名共用的收尾：`place` 做出这一项，做好了把目录的变化反映出来、选中它。 */
  private async settleNamed(
    context: PickerContext,
    change: FileChange,
    place: () => Promise<FsEntry>,
  ): Promise<NameOutcome> {
    let entry: FsEntry;
    try {
      entry = await place();
    } catch (error) {
      // 大小写不同的重名由后台做的时候报（0028），跟界面挡下的重名一样处理
      return isConflict(error)
        ? { status: 'rejected', reason: 'taken' }
        : { status: 'failed', reason: this.failureOf(error) };
    }
    if (context.signal.isCancelled) {
      return SKIPPED;
    }
    this.host.applyFileChange(context, { ...change, added: [entry] });
    this.host.select(context, [entry.path]);
    return { status: 'done', path: entry.path };
  }

  private async discardOne(
    context: PickerContext,
    target: { readonly item: FileItem; readonly mode: 'trash' | 'remove' },
  ): Promise<BatchOutcome | undefined> {
    const { item } = target;
    const { hostId } = context.getState();
    try {
      await this.fs.call(target.mode, { hostId, path: item.path }, { signal: context.signal });
    } catch (error) {
      return { status: 'failed', reason: this.failureOf(error), name: item.name };
    }
    if (!context.signal.isCancelled) {
      this.host.applyFileChange(context, { directory: item.parent, removed: [item.path] });
    }
    return undefined;
  }

  private startJob(context: PickerContext, plan: JobPlan): Promise<BatchOutcome> {
    this.job = { ...plan, nextStep: 0, done: [] };
    return this.runJob(context);
  }

  /** 从停下的那一项接着做到完；`policy` 是用户刚答的，只管这一项。 */
  private async runJob(context: PickerContext, policy?: FsConflictPolicy): Promise<BatchOutcome> {
    const job = this.job;
    if (job === null) {
      return SKIPPED;
    }
    this.host.update(context, { busy: job.mode === 'copy' ? 'copying' : 'moving', conflict: null });
    let answered = policy;
    for (let step = job.steps[job.nextStep]; step !== undefined; step = job.steps[job.nextStep]) {
      const stopped = await this.placeStep(context, { job, step, policy: answered });
      if (stopped !== undefined) {
        return stopped;
      }
      answered = undefined;
      job.nextStep += 1;
    }
    return this.finishJob(context);
  }

  /** 做一项：做好了回 `undefined`、接着做下一项；重名停下等用户答，别的错收尾。 */
  private async placeStep(
    context: PickerContext,
    work: {
      readonly job: PlaceJob;
      readonly step: JobStep;
      readonly policy: FsConflictPolicy | undefined;
    },
  ): Promise<BatchOutcome | undefined> {
    const { job } = work;
    const { item, directory } = work.step;
    const state = context.getState();
    const plan = pasteStepOf(item, {
      mode: job.mode,
      directory,
      existingNames: namesIn(state, directory),
      copyWord: job.copyWord,
    });
    if (plan.kind === 'skip') {
      return undefined;
    }
    const request = { hostId: state.hostId, source: item.path, parent: directory, name: plan.name };
    let entry: FsEntry;
    try {
      entry = await this.fs.call(
        plan.kind,
        { ...request, onConflict: work.policy ?? plan.onConflict },
        { signal: context.signal },
      );
    } catch (error) {
      return this.stopStep(context, { error, name: item.name });
    }
    if (context.signal.isCancelled) {
      return SKIPPED;
    }
    job.done.push(entry.path);
    this.host.applyFileChange(context, { directory, added: [entry] });
    if (plan.kind === 'move') {
      this.host.applyFileChange(context, { directory: item.parent, removed: [item.path] });
    }
    return undefined;
  }

  private stopStep(
    context: PickerContext,
    stop: { readonly error: unknown; readonly name: string },
  ): BatchOutcome {
    if (context.signal.isCancelled) {
      return SKIPPED;
    }
    if (isConflict(stop.error)) {
      this.host.update(context, { busy: null, conflict: { name: stop.name } });
      return { status: 'conflict' };
    }
    return this.finishJob(context, { reason: this.failureOf(stop.error), name: stop.name });
  }

  /** 收尾：选中做好的项；剪贴板里的东西挪走了就清空它。 */
  private finishJob(
    context: PickerContext,
    failure?: { readonly reason: OperationFailure; readonly name: string },
  ): BatchOutcome {
    const job = this.job;
    this.job = null;
    if (job === null) {
      return SKIPPED;
    }
    const hasMovedClipboard = job.isFromClipboard && job.mode === 'move' && job.done.length > 0;
    if (hasMovedClipboard) {
      this.memory.setClipboard(null);
    }
    this.host.update(context, {
      busy: null,
      conflict: null,
      ...(hasMovedClipboard ? { clipboard: null } : {}),
    });
    this.host.select(context, job.done);
    return failure === undefined
      ? { status: 'done', count: job.done.length }
      : { status: 'failed', ...failure };
  }
}
