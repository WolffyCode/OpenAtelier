// 各个文件夹的文件清单（需求 0076）：第一次在一个文件夹里找时建，之后对整个文件夹开一个递归监听，变化攒一小会儿一批改；
// 系统的监听是异步起来的，开监听过一会儿在旁边从头建一份、建好整份换上，监听起来之前盘上的变化也补上；
// 建的时候查询照用旧的，不等（需求 0121）。
// 10 分钟没人找就放掉，同时最多留 8 份，多了先放最久没用的。文件服务自己改了盘上的东西不等监听报，直接记下；
// 找之前先把攒着的变化改进去（需求 0079），刚改名、刚移到废纸篓的马上就找得到、找不到
import { FS_FIND_DEFAULT, type FsKind } from '@openatelier/protocol';
import type { HostTimers } from '../timers.ts';
import { waitUnlessAborted } from './deadline.ts';
import { WATCH_CATCH_UP_MS } from './directory-watches.ts';
import { FileIndex, type FoundItems } from './file-index.ts';
import type { TreeWatchHandlers } from './system-watches.ts';
import { existingDirectory, type PathEntryContext } from './path-entries.ts';

/**
 * 对一个文件夹开递归监听：变了的路径（相对文件夹，按这台系统的分隔符）交给 `onChange`，说不清哪里变了时交 `null`；
 * 同一进程里别的监听开关、可能丢了事件时调 `onResync`（需求 0167）。返回停止的函数。
 */
type IndexWatcherStarter = (root: string, handlers: TreeWatchHandlers) => () => void;

/** 建文件清单要的东西。 */
export interface FileIndexesOptions {
  readonly entries: PathEntryContext;
  readonly timers: HostTimers;
  readonly excludedPaths: ReadonlySet<string>;
  readonly startWatcher: IndexWatcherStarter;
}

/** `fs.findFiles` 的入参（不带 hostId）。 */
export interface FindFilesInput {
  readonly root: string;
  readonly query: string;
  readonly kinds?: readonly FsKind[] | undefined;
  readonly isContiguous?: boolean | undefined;
  readonly limit?: number | undefined;
}

/** 对账时在旁边建的新清单，和建的期间报来的变化（换上以后再改一遍）；`null` 是期间有说不清哪里变了的。 */
interface CatchUp {
  readonly index: FileIndex;
  missed: string[] | null;
}

interface HeldIndex {
  /** 现在答查询的那份。 */
  index: FileIndex;
  readonly stopWatching: () => void;
  readonly cancelCatchUp: () => void;
  catchUp: CatchUp | null;
  /** 旁边那份还在建时又要对账：换上以后再建一份。 */
  isCatchUpQueued: boolean;
  cancelIdle: () => void;
  lastUsedAt: number;
  /** 攒着还没改进清单的变化；`null` 是说不清哪里变了，要整个重建。 */
  pending: string[] | null;
  cancelFlush: (() => void) | null;
  /** 正在改进清单的那一批（一批接一批，不并着改）；找之前等它。 */
  applying: Promise<void>;
}

const IDLE_MS = 600_000;
const MAX_INDEXES = 8;
// 照 VS Code 的监听：变化先攒一小会儿再一起改
const CHANGE_BATCH_MS = 100;
const ALL_KINDS: readonly FsKind[] = ['file', 'dir'];
const RELATIVE_SEPARATOR = '/';
const NEVER_CANCELLED = new AbortController().signal;

/** 一批变化再并进一项：有一项是 `null`（说不清哪里变了）整批就是 `null`。 */
function withChange(changes: string[] | null, change: string | null): string[] | null {
  return change === null || changes === null ? null : [...changes, change];
}

/** 各个文件夹的文件清单。 */
export class FileIndexes {
  private readonly options: FileIndexesOptions;
  private readonly held = new Map<string, HeldIndex>();

  constructor(options: FileIndexesOptions) {
    this.options = options;
  }

  /**
   * 在 `root` 里按名字找：还没有清单就建，建好之前等着。
   * @throws `RemoteError`：`root` 不是绝对路径 `INVALID_INPUT`，不存在、不是目录 `NOT_FOUND`；`signal` 取消时抛取消的原因
   */
  async find(input: FindFilesInput, signal: AbortSignal): Promise<FoundItems> {
    const root = await existingDirectory(input.root, this.options.entries);
    const held = this.hold(root);
    await held.index.whenReady(signal);
    if (held.cancelFlush !== null) {
      held.cancelFlush();
      this.flush(root);
    }
    // 等查询开始时已经排着的那几批改完。等的时候换上了对账那份（换上和补改排在后面），再等一轮，查到的才是一致的样子；
    // 别的后来排进来的不等：盘上一直在变（装依赖、切分支、构建写产物）又改得慢时，查询会一直等到变化停下
    let index: FileIndex;
    do {
      index = held.index;
      await waitUnlessAborted(held.applying, signal);
    } while (index !== held.index);
    return held.index.search({
      query: input.query,
      kinds: new Set(input.kinds ?? ALL_KINDS),
      isContiguous: input.isContiguous ?? false,
      limit: input.limit ?? FS_FIND_DEFAULT,
    });
  }

  private hold(root: string): HeldIndex {
    const existing = this.held.get(root);
    if (existing !== undefined) {
      this.touch(root, existing);
      return existing;
    }
    const { timers } = this.options;
    const index = this.newIndex(root);
    const held: HeldIndex = {
      index,
      stopWatching: this.options.startWatcher(root, {
        onChange: (relative) => this.queue(root, relative),
        onResync: () => this.catchUp(root),
      }),
      cancelCatchUp: timers.schedule(() => this.catchUp(root), WATCH_CATCH_UP_MS),
      catchUp: null,
      isCatchUpQueued: false,
      cancelIdle: () => undefined,
      lastUsedAt: timers.now(),
      pending: [],
      cancelFlush: null,
      applying: Promise.resolve(),
    };
    this.held.set(root, held);
    // 建失败只会是被放掉了（停下了），下次找时从头建
    index.rebuild().catch(() => this.releaseHeld(root, held));
    this.touch(root, held);
    this.releaseOldest();
    return held;
  }

  private newIndex(root: string): FileIndex {
    const { entries, timers, excludedPaths } = this.options;
    return new FileIndex({
      root,
      fileSystem: entries.fileSystem,
      rules: entries.rules,
      timers,
      excludedPaths,
    });
  }

  // 监听起来之前、同一进程里别的监听开关时，盘上的变化系统不会报：在旁边从头建一份，建好整份换上；建的时候查询照用
  // 手上这份，不等。手上这份建好了才开建：首次建清单慢（大文件夹、机器忙）时两遍并着读盘，读盘的线程池和事件循环都被抢，
  // 首次结果更慢。旁边已经在建一份时不停掉它（一直有开关、文件夹大到建一份超过 500 毫秒时会一直换不上），
  // 记下来，它换上以后再从头建一份：它不一定读到了丢掉的变化
  private catchUp(root: string): void {
    const held = this.held.get(root);
    if (held === undefined) {
      return;
    }
    if (held.catchUp !== null) {
      held.isCatchUpQueued = true;
      return;
    }
    const catchUp: CatchUp = { index: this.newIndex(root), missed: [] };
    held.catchUp = catchUp;
    held.index
      .whenReady(NEVER_CANCELLED)
      .then(() => catchUp.index.rebuild())
      .then(
        () => this.swapIn(root, held, catchUp),
        // 建不成只会是被放掉了：放掉时两份都停了，这里没有要收拾的
        () => undefined,
      );
  }

  // 换上排进改清单的那条队：手上那份正在改的那一批改完了再换（换掉正在改的那份，那一批会以「不用了」失败）；
  // 建的期间报来的变化，旧的那份改过了，新的这份读那个目录时不一定赶上，换上以后在同一件事里再改一遍
  // （逐项去看盘上现在的样子，改几遍都一样），查询等这条队就看到一致的样子
  private swapIn(root: string, held: HeldIndex, catchUp: CatchUp): void {
    held.applying = held.applying
      .then(() => {
        if (this.held.get(root) !== held || held.catchUp !== catchUp) {
          return undefined;
        }
        held.catchUp = null;
        const replaced = held.index;
        held.index = catchUp.index;
        replaced.dispose();
        if (held.isCatchUpQueued) {
          held.isCatchUpQueued = false;
          this.catchUp(root);
        }
        const { missed } = catchUp;
        return missed === null ? held.index.rebuild() : held.index.applyChanges(missed);
      })
      .catch(() => this.releaseHeld(root, held));
  }

  /**
   * 文件服务自己改了盘上的这些路径（建、挪、拷、移到废纸篓，绝对路径）：包着它们的清单马上记下，下一次找时先改进去，
   * 不等监听报（监听报得晚，刚改完马上找会找到旧的）。没有清单包着它们时什么都不做。
   */
  noteChanged(paths: readonly string[]): void {
    const { path } = this.options.entries.rules;
    for (const root of this.held.keys()) {
      for (const changed of paths) {
        const relative = path.relative(root, changed);
        const isInside = !relative.startsWith('..') && !path.isAbsolute(relative);
        if (relative === '') {
          this.queue(root, null);
        } else if (isInside) {
          this.queue(root, relative);
        }
      }
    }
  }

  private touch(root: string, held: HeldIndex): void {
    held.cancelIdle();
    held.cancelIdle = this.options.timers.schedule(() => this.release(root), IDLE_MS);
    held.lastUsedAt = this.options.timers.now();
  }

  private releaseOldest(): void {
    if (this.held.size <= MAX_INDEXES) {
      return;
    }
    const [oldest] = [...this.held.entries()].toSorted(
      ([, left], [, right]) => left.lastUsedAt - right.lastUsedAt,
    );
    if (oldest !== undefined) {
      this.release(oldest[0]);
    }
  }

  private release(root: string): void {
    const held = this.held.get(root);
    if (held === undefined) {
      return;
    }
    this.held.delete(root);
    held.index.dispose();
    held.catchUp?.index.dispose();
    held.stopWatching();
    held.cancelCatchUp();
    held.cancelIdle();
    held.cancelFlush?.();
  }

  // 建、改失败多半是这一份已经被放掉了；这时同一个文件夹可能已经又建了一份新的，不能连它也放掉
  private releaseHeld(root: string, held: HeldIndex): void {
    if (this.held.get(root) === held) {
      this.release(root);
    }
  }

  private queue(root: string, relative: string | null): void {
    const held = this.held.get(root);
    if (held === undefined) {
      return;
    }
    const { sep } = this.options.entries.rules.path;
    const change = relative === null ? null : relative.split(sep).join(RELATIVE_SEPARATOR);
    held.pending = withChange(held.pending, change);
    if (held.catchUp !== null) {
      held.catchUp.missed = withChange(held.catchUp.missed, change);
    }
    held.cancelFlush ??= this.options.timers.schedule(() => this.flush(root), CHANGE_BATCH_MS);
  }

  private flush(root: string): void {
    const held = this.held.get(root);
    if (held === undefined) {
      return;
    }
    const changes = held.pending;
    held.pending = [];
    held.cancelFlush = null;
    // 改不进去（读盘出错、被放掉了）就整份放掉，下次找时从头建，不留一份对不上的清单
    held.applying = held.applying
      .then(() => (changes === null ? held.index.rebuild() : held.index.applyChanges(changes)))
      .catch(() => this.releaseHeld(root, held));
  }
}
