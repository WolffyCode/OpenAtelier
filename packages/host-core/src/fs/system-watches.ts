// host 进程里所有系统目录监听（`node:fs` 的 watch）从这里开（需求 0167）。macOS 上 libuv 把一个进程的目录监听合成一条
// FSEvents 事件流，任何一个监听开或关都把整条流拆掉、从「此刻」重建，旧流还没送出的事件就没了，早就生效的监听也一样
// （实测丢的是开关前 0～13 毫秒里正在路上的，约 0.17%，需求 0121）。所以这里记着进程里开着的每个监听：谁开了、谁关了，
// 其余开着的过一会儿各对一次账。
import { watch } from 'node:fs';
import { SYSTEM_TIMERS, type HostTimers } from '../timers.ts';
import { WATCH_CATCH_UP_MS, type StartWatcher } from './directory-watches.ts';

interface TrackedWatch {
  readonly resync: () => void;
}

/**
 * 进程里开着的系统监听的登记处：每开、关一个，就把当时还开着的别的监听记成「可能丢了事件」，过
 * {@link WATCH_CATCH_UP_MS}（新的事件流已经起来了）让它们各对一次账。刚开的那个不算在内：它自己开监听以后就会对账。
 * 一直有开关时不一直往后推：每 500 毫秒对一次，最后一次开关过 500 毫秒再对一次。
 */
export class SystemWatchRegistry {
  private readonly timers: HostTimers;
  private readonly tracked = new Set<TrackedWatch>();
  private readonly affected = new Set<TrackedWatch>();
  private cancelResync: (() => void) | undefined;
  private lastToggleAt = 0;

  constructor(timers: HostTimers) {
    this.timers = timers;
  }

  /** 登记一个刚开的监听，`resync` 是它对一次账的做法；返回关掉时调的函数，调几次都只算一次。 */
  track(resync: () => void): () => void {
    const entry: TrackedWatch = { resync };
    this.noteToggle();
    this.tracked.add(entry);
    return () => {
      if (!this.tracked.delete(entry)) {
        return;
      }
      this.affected.delete(entry);
      this.noteToggle();
    };
  }

  private noteToggle(): void {
    this.tracked.forEach((entry) => this.affected.add(entry));
    this.lastToggleAt = this.timers.now();
    if (this.affected.size === 0) {
      // 要对账的都关了：还排着的那次也不用了
      this.cancelResync?.();
      this.cancelResync = undefined;
      return;
    }
    if (this.cancelResync !== undefined) {
      return;
    }
    this.cancelResync = this.timers.schedule(() => this.resyncAffected(), WATCH_CATCH_UP_MS);
  }

  private resyncAffected(): void {
    this.cancelResync = undefined;
    const entries = [...this.affected];
    this.affected.clear();
    entries.forEach((entry) => entry.resync());
    const sinceLastToggle = this.timers.now() - this.lastToggleAt;
    if (sinceLastToggle >= WATCH_CATCH_UP_MS) {
      return;
    }
    // 最后那次开关后的新事件流还不一定起来了，这中间的变化可能也丢了：再过 500 毫秒对一次。一直有开关时也就是
    // 500 毫秒一次，不跟着开关的频率走
    entries.filter((entry) => this.tracked.has(entry)).forEach((entry) => this.affected.add(entry));
    if (this.affected.size === 0) {
      return;
    }
    this.cancelResync = this.timers.schedule(() => this.resyncAffected(), WATCH_CATCH_UP_MS);
  }
}

// 一个进程一份：事件流是整个进程合着用的
const SYSTEM_WATCHES = new SystemWatchRegistry(SYSTEM_TIMERS);

/**
 * 开一个只看这一层的系统监听（不拖住进程退出），登记进本进程的登记处：别的监听开关以后，它补报一次「说不清是哪一项」
 * （`DirectoryWatches` 当成整个重读），丢的事件由重读补上。
 */
export const startSystemWatcher: StartWatcher = (path) => {
  const watcher = watch(path, { persistent: false });
  const untrack = SYSTEM_WATCHES.track(() => watcher.emit('change', 'rename', null));
  // 出错时 Node 已经把系统监听关了、不再发 close
  watcher.once('close', untrack);
  watcher.once('error', untrack);
  return watcher;
};

/** 递归监听的两种回报：变了的路径（相对文件夹，说不清哪里变了时是 `null`），和该对一次账了。 */
export interface TreeWatchHandlers {
  readonly onChange: (relative: string | null) => void;
  readonly onResync: () => void;
}

/**
 * 对整个文件夹开一个递归监听（不拖住进程退出），登记进本进程的登记处；返回停止的函数。监听出错（比如文件夹被删）时
 * 交 `null`。别的监听开关以后调 `onResync`，由用的一方决定怎么对账：文件清单在旁边从头建一份，不挡查询。
 */
export function watchSystemTree(root: string, handlers: TreeWatchHandlers): () => void {
  const watcher = watch(root, { persistent: false, recursive: true }, (_event, filename) =>
    handlers.onChange(filename),
  );
  const untrack = SYSTEM_WATCHES.track(handlers.onResync);
  watcher.on('error', () => {
    untrack();
    handlers.onChange(null);
  });
  return () => {
    untrack();
    watcher.close();
  };
}
