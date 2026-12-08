import type { StorageChange, StoredSnapshot, WriteBatch } from './records.ts';

/** 写失败的几种原因，见 {@link StorageWriteError}。 */
export type StorageFailureKind =
  /** 写入权编号对不上：别的页面接管了编辑，这一批一条都没写进去。 */
  | 'editor-changed'
  /** 存储空间满了（`QuotaExceededError`）。 */
  | 'quota'
  /** 跟存储的连接断了；WebKit 的存储进程被杀后重开也没用，只能刷新。 */
  | 'connection-lost'
  /** 别的原因。 */
  | 'failed';

/** 存储写失败：事务整个回滚，这一批一条都没写进去。 */
export class StorageWriteError extends Error {
  readonly kind: StorageFailureKind;

  constructor(kind: StorageFailureKind, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'StorageWriteError';
    this.kind = kind;
  }
}

/** 在一个读写事务里，按读到的内容同步算出要写什么，以及要交还给调用方的结果。 */
export type StorageUpdate<Result> = (snapshot: StoredSnapshot) => {
  readonly batch: WriteBatch;
  readonly result: Result;
};

/** 写失败时暂存在这个页面会话里的改动（浏览器里是 `sessionStorage`），刷新后先补回去。 */
export interface StashedWrites {
  /** 暂存时这个页面的写入权编号：刷新后编号没变（中间没人编辑过）才补回去。 */
  readonly epoch: number;
  readonly batch: WriteBatch;
}

/**
 * 工作台的本地存储（浏览器里是 IndexedDB）。只管记录：原子写入、跨表一致的读、核对写入权编号；
 * 记录是什么意思、坏了怎么修都由 client-core 决定。每个有界面的入口都必须提供。
 */
export interface WorkbenchStorage {
  /** 跨表一致的只读快照。 @throws（Promise 失败）读不出来时 */
  read(): Promise<StoredSnapshot>;
  /**
   * 在一个事务里写一批：先核对 `meta` 的写入权编号等于 `epoch`，再按隔离、删除、写入的顺序执行。
   * 写成功后广播给同一来源的其他页面。
   * @throws（Promise 失败）{@link StorageWriteError}：编号对不上、空间满了、连接断了或别的写失败
   */
  write(batch: WriteBatch, epoch: number): Promise<void>;
  /**
   * 在一个读写事务里读出快照，交给 `decide` 同步算出要写的一批再写进去；`decide` 里不能等异步的东西。
   * 给了 `epoch` 就先核对写入权编号。抢编辑权（加编号）和启动清扫用它。
   * @throws（Promise 失败）{@link StorageWriteError}；`decide` 抛错时事务回滚、原样抛出
   */
  update<Result>(decide: StorageUpdate<Result>, epoch?: number): Promise<Result>;
  /** 同一来源的别的页面写成功了就调 `listener`；返回取消监听的函数。 */
  onChange(listener: (change: StorageChange) => void): () => void;
  /**
   * 连接没法再用了就调 `listener`：别的页面要升级数据库（`version-change`，这边已经关掉连接），
   * 或者连接丢了（`connection-lost`）。返回取消监听的函数。
   */
  onClosed(listener: (reason: 'version-change' | 'connection-lost') => void): () => void;
  /** 关掉再重新打开连接；写失败后重试前调。 @throws（Promise 失败）打不开时 */
  reopen(): Promise<void>;
  /**
   * 把还没写进去的改动暂存到这个页面会话里，覆盖上一次暂存的。存下来时带上这个库的结构版本（`stashedRecordOf`）：
   * 同一个标签页刷新进了新版本的程序，暂存里还是旧版本的记录。
   */
  stash(writes: StashedWrites): void;
  /** 读出暂存的改动，按迁移升到这个库现在的版本（`parseStashedWrites`）；没有、认不出来、迁不过来时返回 `undefined`。 */
  readStash(): StashedWrites | undefined;
  /** 清掉暂存的改动。 */
  clearStash(): void;
  /** 申请长期保存（浏览器的 `navigator.storage.persist()`）；返回是否批准了。 */
  requestPersistence(): Promise<boolean>;
}

/** 打开存储的结果。 */
export type StorageOpening =
  /** 数据库版本跟程序要的一样，或者已经按顺序迁移上来了。 */
  | { readonly status: 'ready'; readonly storage: WorkbenchStorage }
  /** 数据来自更新的版本：只读打开，什么都不写。 */
  | { readonly status: 'newer'; readonly storage: WorkbenchStorage }
  /** 要升级数据库，被别的打开着的页面挡住了。 */
  | { readonly status: 'blocked' }
  /** 升级数据库时迁移出错，事务已中止，数据保持原样。 */
  | { readonly status: 'upgrade-failed'; readonly error: unknown }
  /** 存储根本用不了（比如浏览器禁用了 IndexedDB）。 */
  | { readonly status: 'unavailable'; readonly error: unknown };

/** 编辑锁的三种抢法。 */
export type LockMode =
  /** 锁空着才拿，不排队。 */
  | 'if-available'
  /** 排队等，锁一空出来就拿到。 */
  | 'wait'
  /** 从别的页面手里抢过来；那边会收到「锁丢了」。 */
  | 'steal';

/**
 * 编辑锁（浏览器里是 Web Locks）：同一来源的几个页面同一时间只有一个能编辑。
 * 光靠锁不够：抢锁时原来那个页面不会等自己停下来，所以每次写还要核对写入权编号。
 */
export interface EditLock {
  /**
   * 抢锁；拿到了返回 `true`。`if-available` 没拿到返回 `false`；`wait` 一直等，
   * 被后一次 `acquire` 或 `release` 取消时返回 `false`。新的一次 `acquire` 会取消还在排队的那次。
   */
  acquire(mode: LockMode): Promise<boolean>;
  /** 放掉锁，连同还在排队的请求。 */
  release(): void;
  /** 拿着的锁被别的页面抢走了就调 `listener`；返回取消监听的函数。 */
  onLost(listener: () => void): () => void;
}

/** 调度：核心代码没有计时器和动画帧，经它拿。 */
export interface Scheduler {
  /** 下一帧调 `callback`；返回取消的函数。 */
  nextFrame(callback: () => void): () => void;
  /** 过 `delayMs` 毫秒调 `callback`；返回取消的函数。 */
  afterDelay(delayMs: number, callback: () => void): () => void;
  /** 空闲时调 `callback`；返回取消的函数。 */
  whenIdle(callback: () => void): () => void;
}

/** 页面生命周期里存储要知道的几个时刻。 */
export interface Lifecycle {
  /** 页面转成隐藏（浏览器里最后一个可靠的冲刷时机）；返回取消监听的函数。 */
  onHidden(listener: () => void): () => void;
  /**
   * 即将关闭：Mac 客户端的主进程关窗口、退出应用前通知页面，等 `listener` 返回的 Promise 结束再关
   * （最多等多久由主进程定）。返回取消监听的函数。
   */
  onBeforeClose(listener: () => Promise<void>): () => void;
  /** 页面从浏览器的往返缓存（BFCache）里恢复；返回取消监听的函数。 */
  onRestoredFromCache(listener: () => void): () => void;
}

/**
 * 存储要的平台能力：每个有界面的入口都必须提供，不走 `platform.has()` 判断。
 * 浏览器和 Mac 客户端的实现在 `apps/web`，内存版在本包（{@link createMemoryPage}）。
 */
export interface StoragePlatform {
  readonly storage: StorageOpening;
  readonly editLock: EditLock;
  readonly scheduler: Scheduler;
  readonly lifecycle: Lifecycle;
}
