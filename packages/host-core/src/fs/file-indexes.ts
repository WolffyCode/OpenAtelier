// 各个文件夹的文件清单（需求 0076）：第一次在一个文件夹里找时建，之后对整个文件夹开一个递归监听，变化攒一小会儿一批改；
// 系统的监听是异步起来的，开监听过一会儿整份再对一次账，监听起来之前盘上的变化也补上（需求 0121）。
// 10 分钟没人找就放掉，同时最多留 8 份，多了先放最久没用的。文件服务自己改了盘上的东西不等监听报，直接记下；
// 找之前先把攒着的变化改进去（需求 0079），刚改名、刚移到废纸篓的马上就找得到、找不到
import { FS_FIND_DEFAULT, type FsKind } from '@openatelier/protocol';
import type { HostTimers } from '../timers.ts';
import { waitUnlessAborted } from './deadline.ts';
import { WATCH_CATCH_UP_MS } from './directory-watches.ts';
import { FileIndex, type FoundItems } from './file-index.ts';
import { existingDirectory, type PathEntryContext } from './path-entries.ts';

/** 对一个文件夹开递归监听：变了的路径（相对文件夹，按这台系统的分隔符）交给 `onChange`，说不清哪里变了时交 `null`。返回停止的函数。 */
type IndexWatcherStarter = (
  root: string,
  onChange: (relative: string | null) => void,
) => () => void;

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

interface HeldIndex {
  readonly index: FileIndex;
  readonly stopWatching: () => void;
  readonly cancelCatchUp: () => void;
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
    await waitUnlessAborted(held.applying, signal);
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
    const { entries, timers, excludedPaths } = this.options;
    const index = new FileIndex({
      root,
      fileSystem: entries.fileSystem,
      rules: entries.rules,
      timers,
      excludedPaths,
    });
    const held: HeldIndex = {
      index,
      stopWatching: this.options.startWatcher(root, (relative) => this.queue(root, relative)),
      // 监听起来之前的变化系统不会报：到点当成「说不清哪里变了」，整份重建一次
      cancelCatchUp: timers.schedule(() => this.queue(root, null), WATCH_CATCH_UP_MS),
      cancelIdle: () => undefined,
      lastUsedAt: timers.now(),
      pending: [],
      cancelFlush: null,
      applying: Promise.resolve(),
    };
    this.held.set(root, held);
    // 建失败只会是被放掉了（停下了），下次找时从头建
    index.rebuild().catch(() => this.release(root));
    this.touch(root, held);
    this.releaseOldest();
    return held;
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
    held.stopWatching();
    held.cancelCatchUp();
    held.cancelIdle();
    held.cancelFlush?.();
  }

  private queue(root: string, relative: string | null): void {
    const held = this.held.get(root);
    if (held === undefined) {
      return;
    }
    const { sep } = this.options.entries.rules.path;
    held.pending =
      relative === null || held.pending === null
        ? null
        : [...held.pending, relative.split(sep).join(RELATIVE_SEPARATOR)];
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
      .catch(() => this.release(root));
  }
}
