import { ulid } from 'ulid';
import type { HostTimers } from '../timers.ts';
import { deadlineOf, waitUnlessAborted } from './deadline.ts';
import { readDirectoryEntries, type FileSystem, type SnapshotEntry } from './directory-snapshot.ts';
import { notADirectory, remoteErrorOf, timedOut } from './fs-errors.ts';

/** 一个目录的一次读取结果。同一份翻页，内容前后一致。 */
export interface DirectorySnapshot {
  readonly id: string;
  readonly path: string;
  readonly entries: readonly SnapshotEntry[];
  readonly readAt: number;
  /** 读之前目录的修改时间和变更时间：跟现在的对不上，就是目录里加、删、改过名。 */
  readonly modifiedMs: number;
  readonly changedMs: number;
}

/** 建目录缓存要的东西。 */
export interface DirectoryCacheOptions {
  readonly fileSystem: FileSystem;
  readonly timers: HostTimers;
  readonly hasPackages: boolean;
  /** 目录的修改时间能不能说明里面变没变；Windows 上不可靠，每次从头读。 */
  readonly canTrustDirectoryTimes: boolean;
  readonly excludedPaths: ReadonlySet<string>;
}

interface InflightRead {
  readonly promise: Promise<DirectorySnapshot>;
  /** 读完或者读失败时兑现，不会失败。 */
  readonly settled: Promise<void>;
  readonly controller: AbortController;
  waiters: number;
  isSettled: boolean;
}

/** 一次读目录最多等这么久：macOS 受隐私保护的目录会让读盘一直挂着（照内部引擎的注释）。 */
export const READ_TIMEOUT_MS = 5000;
const MAX_SNAPSHOTS = 16;
const SNAPSHOT_TTL_MS = 300_000;

/**
 * 读过的目录：最近 16 份读取结果留 5 分钟，翻页的游标指着其中一份。
 * 同一个目录同时有几个请求在读时共用一次读：读盘的线程池只有 4 个线程，挂住的读会一直占着一个，
 * 共用才不会被同一个挂住的目录占满。所有请求都不等了，这次读才取消。
 */
export class DirectoryCache {
  private readonly options: DirectoryCacheOptions;
  private readonly snapshots = new Map<string, DirectorySnapshot>();
  private readonly latestByPath = new Map<string, string>();
  private readonly inflight = new Map<string, InflightRead>();

  constructor(options: DirectoryCacheOptions) {
    this.options = options;
  }

  /**
   * 读 `path`：目录没变过就用上次的结果，否则重读。
   * @throws `RemoteError`：不存在、不是目录 `NOT_FOUND`，没权限 `PERMISSION_DENIED`，
   *   5 秒读不出来 `TIMEOUT`；`signal` 取消时抛取消的原因
   */
  async open(path: string, signal: AbortSignal): Promise<DirectorySnapshot> {
    const deadline = deadlineOf(signal, READ_TIMEOUT_MS, this.options.timers);
    try {
      return await this.openWithin(path, deadline.signal);
    } catch (error) {
      if (deadline.isTimedOut()) {
        throw timedOut(path, READ_TIMEOUT_MS);
      }
      throw signal.aborted ? signal.reason : remoteErrorOf(error, path);
    } finally {
      deadline.dispose();
    }
  }

  /** 按游标里的编号找一份读取结果；过期、被挤掉了就没有。 */
  find(id: string): DirectorySnapshot | undefined {
    const snapshot = this.snapshots.get(id);
    if (snapshot === undefined || this.isExpired(snapshot)) {
      return undefined;
    }
    // 重新放到最后：最近用过的最后被挤掉
    this.snapshots.delete(id);
    this.snapshots.set(id, snapshot);
    return snapshot;
  }

  private async openWithin(path: string, signal: AbortSignal): Promise<DirectorySnapshot> {
    const info = await waitUnlessAborted(this.options.fileSystem.stat(path), signal);
    if (!info.isDirectory()) {
      throw notADirectory(path);
    }
    const cached = this.latestOf(path);
    const isUnchanged =
      cached !== undefined &&
      this.options.canTrustDirectoryTimes &&
      cached.modifiedMs === info.mtimeMs &&
      cached.changedMs === info.ctimeMs;
    if (isUnchanged) {
      return cached;
    }
    return this.readShared(path, signal);
  }

  private async readShared(path: string, signal: AbortSignal): Promise<DirectorySnapshot> {
    let read = this.inflight.get(path);
    // 已经没人等的那次可能还卡在系统调用里：等它结束再开新的，不多占一个读盘线程
    while (read?.controller.signal.aborted === true) {
      await waitUnlessAborted(read.settled, signal);
      read = this.inflight.get(path);
    }
    read ??= this.startRead(path);
    read.waiters += 1;
    try {
      return await waitUnlessAborted(read.promise, signal);
    } finally {
      read.waiters -= 1;
      if (read.waiters === 0 && !read.isSettled) {
        read.controller.abort(new Error('没人等这次读了'));
      }
    }
  }

  private startRead(path: string): InflightRead {
    const { fileSystem, hasPackages, excludedPaths, timers } = this.options;
    const controller = new AbortController();
    const promise = (async (): Promise<DirectorySnapshot> => {
      // 先取目录的时间再读：读的过程中有变化，下次就对不上、会重读
      const info = await fileSystem.stat(path);
      const entries = await readDirectoryEntries(path, {
        fileSystem,
        signal: controller.signal,
        hasPackages,
        excludedPaths,
      });
      return {
        id: ulid(),
        path,
        entries,
        readAt: timers.now(),
        modifiedMs: info.mtimeMs,
        changedMs: info.ctimeMs,
      };
    })();
    // 这里的回调比等着的请求先登记，所以请求拿到结果时这次读已经记下、标成结束了
    const settle = (): void => {
      read.isSettled = true;
      if (this.inflight.get(path) === read) {
        this.inflight.delete(path);
      }
    };
    const read: InflightRead = {
      promise,
      controller,
      waiters: 0,
      isSettled: false,
      settled: promise.then(
        (snapshot) => {
          this.remember(snapshot);
          settle();
        },
        // 失败由等着的请求各自处理；没人等时（都取消了）这里接住，不算没处理的拒绝
        () => settle(),
      ),
    };
    this.inflight.set(path, read);
    return read;
  }

  private remember(snapshot: DirectorySnapshot): void {
    this.snapshots.set(snapshot.id, snapshot);
    this.latestByPath.set(snapshot.path, snapshot.id);
    for (const [id, stored] of this.snapshots) {
      const isOverLimit = this.snapshots.size > MAX_SNAPSHOTS;
      if (!isOverLimit && !this.isExpired(stored)) {
        break;
      }
      this.snapshots.delete(id);
      if (this.latestByPath.get(stored.path) === id) {
        this.latestByPath.delete(stored.path);
      }
    }
  }

  private latestOf(path: string): DirectorySnapshot | undefined {
    const id = this.latestByPath.get(path);
    return id === undefined ? undefined : this.find(id);
  }

  private isExpired(snapshot: DirectorySnapshot): boolean {
    return this.options.timers.now() - snapshot.readAt > SNAPSHOT_TTL_MS;
  }
}
