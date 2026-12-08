import type { HostTimers } from '../timers.ts';
import type { FileSystem } from './directory-snapshot.ts';

/**
 * 被看着的目录怎么了：`names` 是这几项有增、删、改名、改内容（由订阅方逐个去看现在的样子）；`overflow` 是变化太多、
 * 或者系统没说是哪一项，订阅方整个重读；`gone` 是目录本身不在了，之后不会再报。
 */
export type DirectoryChange =
  | { readonly kind: 'names'; readonly names: readonly string[] }
  | { readonly kind: 'overflow' }
  | { readonly kind: 'gone' };

/** 一批变了的名字：太多时报 `overflow`，逐项报不如让订阅方整个重读。 */
export function changeOfNames(names: readonly string[]): DirectoryChange {
  return names.length > MAX_NAMES_PER_BATCH ? { kind: 'overflow' } : { kind: 'names', names };
}

/** 看一个目录的回调。 */
export type DirectoryChangeListener = (change: DirectoryChange) => void;

/** 系统的目录监听里用到的部分：`node:fs` 的 `watch` 返回的就是。 */
export interface DirectoryWatcher {
  on(event: 'change', listener: (eventType: string, name: string | Buffer | null) => void): unknown;
  on(event: 'error', listener: (error: Error) => void): unknown;
  close(): void;
}

/**
 * 开始看一个目录：用 `node:fs` 的 `watch`。系统什么时候把事件送过来、分几次送，机器一忙就说不准；
 * 测试换成能手动发事件的，合并和溢出才验得稳。
 */
export type StartWatcher = (path: string) => DirectoryWatcher;

interface WatchedDirectory {
  readonly watcher: DirectoryWatcher;
  readonly listeners: Set<DirectoryChangeListener>;
  readonly pendingNames: Set<string>;
  isOverflowing: boolean;
  cancelPending: (() => void) | undefined;
}

/**
 * 系统的目录监听是异步起来的：`watch()` 返回时只是登记了，macOS 上 FSEvents 的事件流由 libuv 在另一个线程里建，
 * 建好那一刻才算起点，之前的变化永远不会报（加压时实测生效要到开监听后 0～28 毫秒，需求 0121）。
 * 用监听的地方开监听以后过这么久再对一次账：比实测的生效时间长得多，机器忙时也够。
 */
export const WATCH_CATCH_UP_MS = 500;

// 系统本来就一批一批送事件（macOS 实测一批要等 40～100 毫秒），同一批在同一轮事件循环里到；攒一小会儿把一批合成一次，
// 攒久了只会拖慢推送：要在 300 毫秒内推到（需求 0031）
const COALESCE_MS = 10;
// 一批变化超过这么多项，逐项报不如让订阅方整个重读
const MAX_NAMES_PER_BATCH = 200;

/**
 * 看目录的变化：只看这一层，同一个目录的几个订阅共用一个系统监听，最后一个退订时关掉。
 * 变化攒 10 毫秒合成一批，报出这一批里变了的名字。
 */
export class DirectoryWatches {
  private readonly fileSystem: FileSystem;
  private readonly timers: HostTimers;
  private readonly startWatcher: StartWatcher;
  private readonly directories = new Map<string, WatchedDirectory>();

  constructor(parts: {
    readonly fileSystem: FileSystem;
    readonly timers: HostTimers;
    readonly startWatcher: StartWatcher;
  }) {
    this.fileSystem = parts.fileSystem;
    this.timers = parts.timers;
    this.startWatcher = parts.startWatcher;
  }

  /**
   * 开始看 `path`，变化经 `listener` 报出来；返回退订函数。
   * @throws 目录看不了时（不存在、没权限；错误原样抛出）
   */
  watch(path: string, listener: DirectoryChangeListener): () => void {
    const watched = this.directories.get(path) ?? this.startWatching(path);
    watched.listeners.add(listener);
    return () => {
      watched.listeners.delete(listener);
      if (watched.listeners.size === 0) {
        this.stopWatching(path, watched);
      }
    };
  }

  private startWatching(path: string): WatchedDirectory {
    const watcher = this.startWatcher(path);
    const watched: WatchedDirectory = {
      watcher,
      listeners: new Set(),
      pendingNames: new Set(),
      isOverflowing: false,
      cancelPending: undefined,
    };
    watcher.on('change', (_event, name) => this.collect(path, watched, name));
    // 目录被删、被挪走时有的系统报错、有的只报一次 rename：都去查一次目录还在不在
    watcher.on('error', () => this.collect(path, watched, null));
    this.directories.set(path, watched);
    return watched;
  }

  private collect(path: string, watched: WatchedDirectory, name: string | Buffer | null): void {
    if (typeof name === 'string') {
      watched.pendingNames.add(name);
    } else {
      watched.isOverflowing = true;
    }
    if (watched.pendingNames.size > MAX_NAMES_PER_BATCH) {
      watched.isOverflowing = true;
    }
    if (watched.cancelPending !== undefined) {
      return;
    }
    watched.cancelPending = this.timers.schedule(() => {
      watched.cancelPending = undefined;
      void this.report(path, watched);
    }, COALESCE_MS);
  }

  private async report(path: string, watched: WatchedDirectory): Promise<void> {
    const names = [...watched.pendingNames];
    const isOverflowing = watched.isOverflowing;
    watched.pendingNames.clear();
    watched.isOverflowing = false;
    const isStillThere = await this.fileSystem.stat(path).then(
      (info) => info.isDirectory(),
      () => false,
    );
    const change = this.changeOf({ isStillThere, isOverflowing, names });
    for (const listener of watched.listeners) {
      listener(change);
    }
    if (!isStillThere) {
      this.stopWatching(path, watched);
    }
  }

  private changeOf(batch: {
    readonly isStillThere: boolean;
    readonly isOverflowing: boolean;
    readonly names: readonly string[];
  }): DirectoryChange {
    if (!batch.isStillThere) {
      return { kind: 'gone' };
    }
    return batch.isOverflowing ? { kind: 'overflow' } : changeOfNames(batch.names);
  }

  private stopWatching(path: string, watched: WatchedDirectory): void {
    watched.cancelPending?.();
    watched.cancelPending = undefined;
    watched.watcher.close();
    watched.listeners.clear();
    if (this.directories.get(path) === watched) {
      this.directories.delete(path);
    }
  }
}
