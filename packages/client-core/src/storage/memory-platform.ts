import {
  StorageWriteError,
  type EditLock,
  type Lifecycle,
  type LockMode,
  type Scheduler,
  type StashedWrites,
  type StorageFailureKind,
  type StorageOpening,
  type StoragePlatform,
  type StorageUpdate,
  type WorkbenchStorage,
} from './platform.ts';
import {
  changeOf,
  type QuarantineRecord,
  type StorageChange,
  type StoredSnapshot,
  type WriteBatch,
} from './records.ts';
import { epochOf } from './repair.ts';

// 内存版只给测试用：浏览器测试和 Node 测试都要能跑，所以不用 DOM 的 structuredClone，记录本来就是 JSON
function copyOf<Value>(value: Value): Value {
  return value === undefined ? value : JSON.parse(JSON.stringify(value));
}

/** 几个「页面」共用的一份内存存储：每个页面 {@link MemoryStorageHub.connect} 一次。 */
export interface MemoryStorageHub {
  /** 开一个页面的连接。 */
  connect(): StorageOpening;
  /** 现在存着的内容（拷贝）。 */
  read(): StoredSnapshot;
  /** 隔离表里的内容（拷贝）。 */
  quarantine(): QuarantineRecord[];
  /** 不经核对直接改存储，测试用来把存储写成要的样子。 */
  seed(snapshot: Partial<StoredSnapshot>): void;
  /** 接下来 `count` 次写（含 `update`）都按 `kind` 失败。 */
  failWrites(kind: StorageFailureKind, count: number): void;
  /** 让所有连接收到「连接没法再用了」。 */
  close(reason: 'version-change' | 'connection-lost'): void;
}

interface Connection {
  readonly changeListeners: Set<(change: StorageChange) => void>;
  readonly closeListeners: Set<(reason: 'version-change' | 'connection-lost') => void>;
}

interface Tables {
  meta: unknown;
  canvases: Map<string, unknown>;
  tabStates: Map<string, unknown>;
  quarantine: QuarantineRecord[];
}

function applyBatch(tables: Tables, batch: WriteBatch): void {
  tables.quarantine.push(...copyOf(batch.quarantine));
  const clearedCanvases = new Set<unknown>(batch.deleteTabStatesOfCanvases);
  for (const [tabId, record] of tables.tabStates) {
    const canvasId =
      typeof record === 'object' && record !== null && 'canvasId' in record
        ? record.canvasId
        : undefined;
    if (clearedCanvases.has(canvasId)) {
      tables.tabStates.delete(tabId);
    }
  }
  batch.deleteCanvases.forEach((key) => tables.canvases.delete(key));
  batch.deleteTabStates.forEach((key) => tables.tabStates.delete(key));
  batch.putCanvases.forEach((record) => tables.canvases.set(record.id, copyOf(record)));
  batch.putTabStates.forEach((record) => tables.tabStates.set(record.tabId, copyOf(record)));
  if (batch.meta !== undefined) {
    tables.meta = copyOf(batch.meta);
  }
}

function snapshotOf(tables: Tables): StoredSnapshot {
  const entries = (table: Map<string, unknown>) =>
    [...table].map(([key, value]) => ({ key, value: copyOf(value) }));
  return {
    meta: copyOf(tables.meta),
    canvases: entries(tables.canvases),
    tabStates: entries(tables.tabStates),
  };
}

/** 建一份内存存储，给测试模拟同一来源的几个页面。 */
export function createMemoryStorageHub(): MemoryStorageHub {
  const tables: Tables = {
    meta: undefined,
    canvases: new Map(),
    tabStates: new Map(),
    quarantine: [],
  };
  const connections = new Set<Connection>();
  const failures: { kind: StorageFailureKind; count: number } = { kind: 'failed', count: 0 };
  const failIfInjected = (): void => {
    if (failures.count > 0) {
      failures.count -= 1;
      throw new StorageWriteError(failures.kind, `测试注入的写失败：${failures.kind}`);
    }
  };
  const commit = (from: Connection, batch: WriteBatch, epoch: number | undefined): void => {
    failIfInjected();
    if (epoch !== undefined && epochOf(tables.meta) !== epoch) {
      throw new StorageWriteError('editor-changed', '写入权编号对不上');
    }
    applyBatch(tables, batch);
    const change = changeOf(batch);
    connections.forEach((connection) => {
      if (connection !== from) {
        connection.changeListeners.forEach((listener) => listener(change));
      }
    });
  };
  return {
    connect: () => {
      const connection: Connection = { changeListeners: new Set(), closeListeners: new Set() };
      connections.add(connection);
      return { status: 'ready', storage: memoryStorage(connection, { tables, commit }) };
    },
    read: () => snapshotOf(tables),
    quarantine: () => copyOf(tables.quarantine),
    seed: (snapshot) => {
      if ('meta' in snapshot) {
        tables.meta = copyOf(snapshot.meta);
      }
      snapshot.canvases?.forEach((entry) => tables.canvases.set(entry.key, copyOf(entry.value)));
      snapshot.tabStates?.forEach((entry) => tables.tabStates.set(entry.key, copyOf(entry.value)));
    },
    failWrites: (kind, count) => {
      failures.kind = kind;
      failures.count = count;
    },
    close: (reason) =>
      connections.forEach((connection) =>
        connection.closeListeners.forEach((listener) => listener(reason)),
      ),
  };
}

function memoryStorage(
  connection: Connection,
  shared: {
    readonly tables: Tables;
    readonly commit: (from: Connection, batch: WriteBatch, epoch: number | undefined) => void;
  },
): WorkbenchStorage {
  let stashed: StashedWrites | undefined;
  return {
    read: () => Promise.resolve(snapshotOf(shared.tables)),
    write: (batch, epoch) => Promise.resolve().then(() => shared.commit(connection, batch, epoch)),
    update: <Result>(decide: StorageUpdate<Result>, epoch?: number) =>
      Promise.resolve().then(() => {
        const { batch, result } = decide(snapshotOf(shared.tables));
        shared.commit(connection, batch, epoch);
        return result;
      }),
    onChange: (listener) => listenTo(connection.changeListeners, listener),
    onClosed: (listener) => listenTo(connection.closeListeners, listener),
    reopen: () => Promise.resolve(),
    stash: (writes) => {
      stashed = copyOf(writes);
    },
    readStash: () => copyOf(stashed),
    clearStash: () => {
      stashed = undefined;
    },
    requestPersistence: () => Promise.resolve(true),
  };
}

/** 几个「页面」共用的编辑锁：每个页面 {@link MemoryLockHub.lock} 一次。 */
export interface MemoryLockHub {
  lock(): EditLock;
}

interface LockClient {
  readonly lostListeners: Set<() => void>;
  waiting: ((isAcquired: boolean) => void) | undefined;
}

// 一把锁的排队状态：谁拿着、谁在排队。抢锁时原来拿着的那个马上收到「锁丢了」
class MemoryLockState {
  private holder: LockClient | undefined;
  private readonly queue: LockClient[] = [];

  acquire(client: LockClient, mode: LockMode): Promise<boolean> {
    this.cancelWaiting(client);
    if (this.holder === client) {
      return Promise.resolve(true);
    }
    if (this.holder === undefined || mode === 'steal') {
      const previous = this.holder;
      this.holder = client;
      previous?.lostListeners.forEach((listener) => listener());
      return Promise.resolve(true);
    }
    if (mode === 'if-available') {
      return Promise.resolve(false);
    }
    return new Promise((resolve) => {
      client.waiting = resolve;
      this.queue.push(client);
    });
  }

  release(client: LockClient): void {
    this.cancelWaiting(client);
    if (this.holder !== client) {
      return;
    }
    this.holder = this.queue.shift();
    const resolve = this.holder?.waiting;
    if (this.holder !== undefined) {
      this.holder.waiting = undefined;
    }
    resolve?.(true);
  }

  private cancelWaiting(client: LockClient): void {
    const index = this.queue.indexOf(client);
    if (index >= 0) {
      this.queue.splice(index, 1);
    }
    const resolve = client.waiting;
    client.waiting = undefined;
    resolve?.(false);
  }
}

/** 建一把内存里的编辑锁，给测试模拟同一来源的几个页面抢锁、排队、接管。 */
export function createMemoryLockHub(): MemoryLockHub {
  const state = new MemoryLockState();
  return {
    lock: () => {
      const client: LockClient = { lostListeners: new Set(), waiting: undefined };
      return {
        acquire: (mode) => state.acquire(client, mode),
        release: () => state.release(client),
        onLost: (listener) => listenTo(client.lostListeners, listener),
      };
    },
  };
}

function listenTo<Listener>(listeners: Set<Listener>, listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function runAll(callbacks: readonly (() => void)[]): void {
  callbacks.forEach((callback) => callback());
}

function queueCallback(list: (() => void)[], callback: () => void): () => void {
  list.push(callback);
  return () => {
    const index = list.indexOf(callback);
    if (index >= 0) {
      list.splice(index, 1);
    }
  };
}

/** 手动推进的调度：测试自己决定什么时候过一帧、过多少毫秒、什么时候空闲。 */
export interface ManualScheduler extends Scheduler {
  /** 过一帧：调排着的下一帧回调。 */
  runFrame(): void;
  /** 时间往前走 `ms` 毫秒，到点的回调按时间顺序调。 */
  advance(ms: number): void;
  /** 现在是第几毫秒：从建好时的 0 算起，只随 `advance` 往前走。 */
  now(): number;
  /** 调排着的空闲回调。 */
  runIdle(): void;
}

/** 建一个手动推进的调度。 */
export function createManualScheduler(): ManualScheduler {
  let now = 0;
  let frames: (() => void)[] = [];
  let idle: (() => void)[] = [];
  const timers = new Set<{ readonly at: number; readonly callback: () => void }>();
  return {
    nextFrame: (callback) => queueCallback(frames, callback),
    whenIdle: (callback) => queueCallback(idle, callback),
    afterDelay: (delayMs, callback) => {
      const timer = { at: now + delayMs, callback };
      timers.add(timer);
      return () => timers.delete(timer);
    },
    runFrame: () => {
      const due = frames;
      frames = [];
      runAll(due);
    },
    runIdle: () => {
      const due = idle;
      idle = [];
      runAll(due);
    },
    now: () => now,
    advance: (ms) => {
      now += ms;
      const due = [...timers]
        .filter((timer) => timer.at <= now)
        .toSorted((first, second) => first.at - second.at);
      due.forEach((timer) => timers.delete(timer));
      runAll(due.map((timer) => timer.callback));
    },
  };
}

/** 手动触发的页面生命周期。 */
export interface ManualLifecycle extends Lifecycle {
  /** 页面转成隐藏。 */
  hide(): void;
  /** 即将关闭：等所有监听者都结束。 */
  beforeClose(): Promise<void>;
  /** 从往返缓存里恢复。 */
  restoreFromCache(): void;
}

/** 建一个手动触发的页面生命周期。 */
export function createManualLifecycle(): ManualLifecycle {
  const hidden = new Set<() => void>();
  const closing = new Set<() => Promise<void>>();
  const restored = new Set<() => void>();
  return {
    onHidden: (listener) => listenTo(hidden, listener),
    onBeforeClose: (listener) => listenTo(closing, listener),
    onRestoredFromCache: (listener) => listenTo(restored, listener),
    hide: () => hidden.forEach((listener) => listener()),
    beforeClose: async () => {
      await Promise.all([...closing].map((listener) => listener()));
    },
    restoreFromCache: () => restored.forEach((listener) => listener()),
  };
}

/** 内存版的一个「页面」：它的平台能力，以及测试用来推进时间、触发事件的把手。 */
export interface MemoryPage {
  readonly platform: StoragePlatform;
  readonly scheduler: ManualScheduler;
  readonly lifecycle: ManualLifecycle;
}

/**
 * 在共用的内存存储和编辑锁上开一个「页面」，给测试用。同一对 `storage`、`locks` 上开几个，
 * 就是同一来源的几个标签页；不给就各用一份新的。
 */
export function createMemoryPage(
  shared: { readonly storage: MemoryStorageHub; readonly locks: MemoryLockHub } = {
    storage: createMemoryStorageHub(),
    locks: createMemoryLockHub(),
  },
): MemoryPage {
  const scheduler = createManualScheduler();
  const lifecycle = createManualLifecycle();
  return {
    platform: {
      storage: shared.storage.connect(),
      editLock: shared.locks.lock(),
      scheduler,
      lifecycle,
    },
    scheduler,
    lifecycle,
  };
}
