import { createChangeNotifier } from '@openatelier/sdk';
import type { StashedWrites, StoragePlatform, WorkbenchStorage } from './platform.ts';
import {
  EMPTY_BATCH,
  epochOf,
  mergeBatches,
  parseMeta,
  partitionOf,
  stampBatch,
  type MetaRecord,
  type PartitionBatch,
  type PartitionSnapshot,
  type StorageChange,
  type StoredSnapshot,
  type TouchedRecord,
  type WriteBatch,
} from './records.ts';
import { WriteQueue, type SaveProblem } from './write-queue.ts';

/** 只读的原因，决定顶上提示什么。 */
export type ReadOnlyReason =
  /** 画布正在另一个标签页里编辑；可以「在这里编辑」接管。 */
  | 'other-tab'
  /** 版本对不上要删库重建，被别的打开着的页面挡住了。 */
  | 'upgrade-blocked'
  /** 别的页面删库重建了，这边的连接已经关掉，要刷新。 */
  | 'upgraded-elsewhere'
  /** 存储用不了。 */
  | 'unavailable';

/** 存储现在的状况：能编辑（可能有写不进去的问题），或者只读。 */
export type PersistenceStatus =
  | { readonly mode: 'editing'; readonly problem: SaveProblem | null }
  | { readonly mode: 'read-only'; readonly reason: ReadOnlyReason };

/** 分区要重新读的范围：整个分区，或者别的窗口动到的那几条。 */
export type PartitionChange =
  | { readonly kind: 'all' }
  | { readonly kind: 'records'; readonly touched: readonly Omit<TouchedRecord, 'partition'>[] };

/** 分区的主人读的时候交的：按读出来的这一份同步算出要写回的修复，和要交还的结果。 */
export type PartitionDecide<Result> = (snapshot: PartitionSnapshot) => {
  readonly batch: PartitionBatch;
  readonly result: Result;
};

/**
 * 存储里的一个分区（需求 0281）：分区的主人（担某个界面角色的那一方）经它读写自己的记录，编辑锁、写入权编号、写入队列、
 * 暂存都由内核办。
 */
export interface StoragePartition {
  /**
   * 读出这一份交给 `decide` 修好：能编辑时在核对写入权编号的同一个事务里写回修复；只读、存储用不了时照样读、修，修复不写。
   * 修复写不进去时会话转成只读、等锁，这一次照只读的读法给数据。
   * @throws（Promise 失败）存储读不出来时
   */
  load<Result>(decide: PartitionDecide<Result>): Promise<Result>;
  /**
   * 只在能编辑时用：在核对写入权编号的同一个事务里读出这一份、写回 `decide` 算出的一批。启动清扫这类要知道写没写成的用它。
   * 写不进去只把错抛出去，会话照旧能编辑、排着的写照常写。
   * @throws（Promise 失败）只读时、写不进去时
   */
  update<Result>(decide: PartitionDecide<Result>): Promise<Result>;
  /** 交给写入队列：按先后合并、失败重试、写不进去提示、刷新前暂存；只读时丢掉。 */
  write(batch: PartitionBatch): void;
  /** 前面交的都写进去以后调 `callback`；只读时马上调。 */
  afterSaved(callback: () => void): void;
  /** 马上把写入队列里攒着的写掉。 */
  flush(): Promise<void>;
  /**
   * 内核要冲刷时（页面隐藏、关窗口前、{@link StorageSession.flush}）先调 `listener`：主人把自己还攒着没交的改动交上来、
   * 写掉再结束。回取消的函数。
   */
  onFlush(listener: () => Promise<void>): () => void;
  /** 要重新读：拿到编辑权、换成只读、别的窗口写了这一份；回取消的函数。 */
  onReload(listener: (change: PartitionChange) => void): () => void;
}

/** {@link StorageSession.open} 的参数。 */
export interface StorageSessionOptions {
  readonly platform: StoragePlatform;
  readonly appVersion: string;
  readonly log: {
    readonly warn: (message: string) => void;
    readonly error: (message: string, error: unknown) => void;
  };
}

const STATUS_BY_OPENING = {
  blocked: 'upgrade-blocked',
  unavailable: 'unavailable',
} as const satisfies Record<string, ReadOnlyReason>;

/** 抢编辑权那个事务里做的：写入权编号加一，补回暂存的改动（中间没人编辑过才补）。 */
function claimBatch(
  snapshot: StoredSnapshot,
  stash: StashedWrites | undefined,
): { batch: WriteBatch; result: { epoch: number; meta: MetaRecord } } {
  const previousEpoch = epochOf(snapshot.meta);
  const epoch = previousEpoch + 1;
  const isStashApplied = stash !== undefined && stash.epoch === previousEpoch;
  const meta: MetaRecord = {
    editorEpoch: epoch,
    isPersistenceGranted: parseMeta(snapshot.meta)?.isPersistenceGranted,
  };
  const stashBatch = isStashApplied ? stash.batch : EMPTY_BATCH;
  return {
    batch: mergeBatches([stashBatch, { ...EMPTY_BATCH, meta }]),
    result: { epoch, meta },
  };
}

/**
 * 工作台的存储会话（需求 0281 从原来的画布存储里分出来的内核那一半）：决定这个页面能编辑还是只读，抢编辑锁和写入权编号，
 * 把各分区交来的改动交给写入队列；只读时跟着别的页面写的改动叫动到的分区重新读，锁空出来或者用户点「在这里编辑」时接管。
 * 记录是什么意思、坏了怎么修归分区的主人。
 */
export class StorageSession {
  private readonly options: StorageSessionOptions;
  private readonly storage: WorkbenchStorage | undefined;
  private readonly changes = createChangeNotifier();
  private readonly reloadListeners = new Map<string, Set<(change: PartitionChange) => void>>();
  private readonly partitions = new Map<string, StoragePartition>();
  private readonly flushListeners = new Set<() => Promise<void>>();
  private status: PersistenceStatus = { mode: 'read-only', reason: 'other-tab' };
  private queue: WriteQueue | undefined;
  private meta: MetaRecord = { editorEpoch: 0 };
  private isClosed = false;

  private constructor(options: StorageSessionOptions, storage: WorkbenchStorage | undefined) {
    this.options = options;
    this.storage = storage;
  }

  /** 打开存储会话：锁空着就抢过来，锁被别的页面拿着、或者存储用不了，就只读。 */
  static async open(options: StorageSessionOptions): Promise<StorageSession> {
    const { storage: opening } = options.platform;
    if (opening.status === 'ready') {
      const session = new StorageSession(options, opening.storage);
      await session.start();
      return session;
    }
    const session = new StorageSession(options, undefined);
    if (opening.status !== 'blocked') {
      options.log.error('存储打不开', opening.error);
    }
    session.setStatus({ mode: 'read-only', reason: STATUS_BY_OPENING[opening.status] });
    return session;
  }

  /** 现在的状况；变了就通知 {@link subscribe} 的监听者。 */
  getStatus(): PersistenceStatus {
    return this.status;
  }

  /** 是不是只读：别的页面在编辑、存储用不了。 */
  isReadOnly(): boolean {
    return this.status.mode === 'read-only';
  }

  subscribe(listener: () => void): () => void {
    return this.changes.subscribe(listener);
  }

  /** 一个分区（界面角色名）；同一个名字回同一个。 */
  partition(name: string): StoragePartition {
    const existing = this.partitions.get(name);
    if (existing !== undefined) {
      return existing;
    }
    const created = this.createPartition(name);
    this.partitions.set(name, created);
    return created;
  }

  /** 用户点「在这里编辑」：从别的页面手里把锁抢过来，接着编辑（那边变成只读）。 */
  async takeOver(): Promise<void> {
    if (this.storage === undefined || this.status.mode === 'editing') {
      return;
    }
    const isAcquired = await this.options.platform.editLock.acquire('steal');
    if (isAcquired) {
      await this.becomeEditor();
    }
  }

  /** 各分区的主人先把攒着的交上来，再把写入队列马上写掉；页面隐藏、关窗口前调。只读时马上结束。 */
  async flush(): Promise<void> {
    await Promise.all([...this.flushListeners].map((listener) => listener()));
    await this.queue?.flushNow();
  }

  /** 关掉会话：放掉锁，不再听存储和页面的事件。 */
  close(): void {
    this.isClosed = true;
    this.queue?.stop();
    this.options.platform.editLock.release();
  }

  private createPartition(name: string): StoragePartition {
    const listeners = new Set<(change: PartitionChange) => void>();
    this.reloadListeners.set(name, listeners);
    return {
      load: (decide) => this.loadPartition(name, decide),
      update: (decide) => this.updatePartition(name, decide),
      write: (batch) => this.queue?.enqueue(stampBatch(name, batch, this.stamp())),
      afterSaved: (callback) => {
        if (this.queue === undefined) {
          callback();
          return;
        }
        this.queue.afterSaved(callback);
      },
      flush: () => this.queue?.flushNow() ?? Promise.resolve(),
      onFlush: (listener) => {
        this.flushListeners.add(listener);
        return () => this.flushListeners.delete(listener);
      },
      onReload: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };
  }

  private stamp(): { readonly now: string; readonly appVersion: string } {
    return { now: new Date().toISOString(), appVersion: this.options.appVersion };
  }

  private async loadPartition<Result>(
    name: string,
    decide: PartitionDecide<Result>,
  ): Promise<Result> {
    const storage = this.storage;
    if (storage === undefined) {
      return decide({}).result;
    }
    if (this.queue !== undefined) {
      try {
        return await this.writeDecided(storage, name, decide);
      } catch (error) {
        this.options.log.error(`分区 ${name} 的修复没写回去，转成只读`, error);
        this.giveUpEditing(name);
      }
    }
    return decide(partitionOf(await storage.read(), name)).result;
  }

  private async updatePartition<Result>(
    name: string,
    decide: PartitionDecide<Result>,
  ): Promise<Result> {
    const storage = this.storage;
    if (storage === undefined || this.queue === undefined) {
      throw new Error(`分区 ${name} 现在只读，不能写`);
    }
    // 一个事务没写成只抛出去（复审 RM1）：不停写、不转只读，排着的写照常写；编辑权真被抢走了由写入队列、编辑锁那边办
    return this.writeDecided(storage, name, decide);
  }

  // 在核对写入权编号的同一个事务里读出这个分区、写回主人算出的一批
  private writeDecided<Result>(
    storage: WorkbenchStorage,
    name: string,
    decide: PartitionDecide<Result>,
  ): Promise<Result> {
    return storage.update((snapshot) => {
      const { batch, result } = decide(partitionOf(snapshot, name));
      return { batch: stampBatch(name, batch, this.stamp()), result };
    }, this.meta.editorEpoch);
  }

  // 分区读出时修复没写成：照抢编辑权失败的做法停写、转只读、等锁（需求 0281 一审 M1）。不然会话还当自己能编辑，主人
  // 以为修复写进去了，之后的写会盖掉还没进隔离表的原样记录。停之前先叫各分区的主人把攒着的交上来、连同排着的一起暂存，
  // 再拿到编辑权时补回去，不丢（复审 RM1）。`except` 这个分区已经在按只读的读法拿数据，不用再叫它重读
  private giveUpEditing(except: string): void {
    if (this.status.mode !== 'editing') {
      return;
    }
    // 主人交上来的那一下是同步进队列的，冲刷本身不等：马上就停
    this.flushListeners.forEach((listener) => void listener());
    this.queue?.stash();
    this.stopWriting();
    this.becomeReadOnly('other-tab', except);
    this.waitForLock();
  }

  private async start(): Promise<void> {
    this.listenToPlatform();
    await this.claimOrWait();
  }

  private async claimOrWait(): Promise<void> {
    const isAcquired = await this.options.platform.editLock.acquire('if-available');
    if (isAcquired) {
      await this.becomeEditor();
      return;
    }
    this.becomeReadOnly('other-tab');
    this.waitForLock();
  }

  private listenToPlatform(): void {
    const { editLock, lifecycle } = this.options.platform;
    editLock.onLost(() => this.loseEditing());
    lifecycle.onHidden(() => void this.flush());
    lifecycle.onBeforeClose(() => this.flush());
    lifecycle.onRestoredFromCache(() => void this.restoreFromCache());
    this.storage?.onChange((change) => this.handleStorageChange(change));
    this.storage?.onClosed((reason) => this.handleClosed(reason));
  }

  private async becomeEditor(): Promise<void> {
    const storage = this.storage;
    if (storage === undefined || this.isClosed) {
      return;
    }
    const stash = storage.readStash();
    let claimed: { epoch: number; meta: MetaRecord };
    try {
      claimed = await storage.update((snapshot) => claimBatch(snapshot, stash));
    } catch (error) {
      this.options.log.error('没能拿到编辑权', error);
      this.options.platform.editLock.release();
      this.becomeReadOnly('other-tab');
      this.waitForLock();
      return;
    }
    storage.clearStash();
    this.meta = claimed.meta;
    this.queue = new WriteQueue({
      storage,
      scheduler: this.options.platform.scheduler,
      epoch: claimed.epoch,
      onProblem: (problem) => this.setStatus({ mode: 'editing', problem }),
      onEditorLost: () => this.loseEditing(),
      logError: this.options.log.error,
    });
    this.setStatus({ mode: 'editing', problem: null });
    this.emitReload(() => ({ kind: 'all' }));
    if (claimed.meta.isPersistenceGranted === undefined) {
      void this.requestPersistence();
    }
  }

  private async requestPersistence(): Promise<void> {
    const isGranted = await this.storage?.requestPersistence();
    if (isGranted === undefined || this.queue === undefined) {
      return;
    }
    this.meta = { ...this.meta, isPersistenceGranted: isGranted };
    this.queue.enqueue({ ...EMPTY_BATCH, meta: this.meta });
  }

  private loseEditing(): void {
    if (this.status.mode !== 'editing') {
      return;
    }
    this.stopWriting();
    this.becomeReadOnly('other-tab');
    this.waitForLock();
  }

  // 不再写：丢掉没写的改动，放掉锁（锁已经被抢走时什么都不做）
  private stopWriting(): void {
    this.queue?.stop();
    this.queue = undefined;
    this.options.platform.editLock.release();
  }

  private waitForLock(): void {
    void this.options.platform.editLock.acquire('wait').then((isAcquired) => {
      if (isAcquired && this.status.mode === 'read-only') {
        return this.becomeEditor();
      }
      return undefined;
    });
  }

  private async restoreFromCache(): Promise<void> {
    if (this.storage === undefined || this.isClosed) {
      return;
    }
    // 往返缓存里恢复的页面可能已经被别的页面接管过：先只读，再重新抢
    this.stopWriting();
    this.setStatus({ mode: 'read-only', reason: 'other-tab' });
    await this.claimOrWait();
  }

  private becomeReadOnly(reason: ReadOnlyReason, except?: string): void {
    this.setStatus({ mode: 'read-only', reason });
    this.emitReload((partition) => (partition === except ? undefined : { kind: 'all' }));
  }

  // 别的页面写了：只读、因为别的窗口在编辑的时候，叫动到的分区重新读
  private handleStorageChange(change: StorageChange): void {
    if (this.status.mode !== 'read-only' || this.status.reason !== 'other-tab') {
      return;
    }
    this.emitReload((partition) => {
      const touched = change.touched
        .filter((record) => record.partition === partition)
        .map(({ collection, key, group }) => ({ collection, key, group }));
      return touched.length === 0 ? undefined : { kind: 'records', touched };
    });
  }

  private handleClosed(reason: 'version-change' | 'connection-lost'): void {
    if (reason === 'connection-lost') {
      return;
    }
    this.stopWriting();
    this.setStatus({ mode: 'read-only', reason: 'upgraded-elsewhere' });
  }

  private emitReload(changeOf: (partition: string) => PartitionChange | undefined): void {
    for (const [partition, listeners] of this.reloadListeners) {
      const change = changeOf(partition);
      if (change !== undefined) {
        listeners.forEach((listener) => listener(change));
      }
    }
  }

  private setStatus(status: PersistenceStatus): void {
    this.status = status;
    this.changes.notify();
  }
}
