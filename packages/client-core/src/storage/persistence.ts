import type { CanvasId, ModelDefinition, TabId } from '@openatelier/sdk';
import { isCanvasId } from '../ids.ts';
import type { CanvasListState } from '../models/canvas-list-model.ts';
import { createChangeNotifier } from '../notifier.ts';
import { ChangeTracker, type LoadedData, type TabNotice } from './change-tracker.ts';
import { claimEditor, sweepOrphanTabStates, type ClaimResult } from './editor-claim.ts';
import type { StoragePlatform, WorkbenchStorage } from './platform.ts';
import type { StorageChange } from './records.ts';
import type { CanvasLayout } from './repair-canvas.ts';
import { repairWorkbench, type RepairContext, type RepairedWorkbench } from './repair.ts';
import { restoreTabState, type RestoredTabState } from './tab-state.ts';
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

/** 要整个换掉的范围：整个工作台，或者几张画布。 */
export type ReloadScope =
  { readonly kind: 'all' } | { readonly kind: 'canvases'; readonly canvasIds: readonly CanvasId[] };

/** {@link WorkbenchPersistence.open} 的参数。 */
export interface PersistenceOptions {
  readonly platform: StoragePlatform;
  readonly appVersion: string;
  readonly firstCanvas: RepairContext['firstCanvas'];
  readonly unreadableCanvas: RepairContext['unreadableCanvas'];
  readonly log: {
    readonly warn: (message: string) => void;
    readonly error: (message: string, error: unknown) => void;
  };
}

/** 工作台从存储里读出来的样子：画布列表模型的参数、各画布的布局、读不出来的画布。 */
export interface LoadedWorkbench {
  readonly list: CanvasListState;
  readonly unreadableCanvasIds: ReadonlySet<CanvasId>;
}

const STATUS_BY_OPENING = {
  blocked: 'upgrade-blocked',
  unavailable: 'unavailable',
} as const satisfies Record<string, ReadOnlyReason>;

function loadedDataOf(workbench: RepairedWorkbench): LoadedData {
  return {
    list: { canvases: workbench.canvases, activeCanvasId: workbench.activeCanvasId },
    layouts: workbench.layouts,
    tabStates: workbench.tabStates,
    isPersistenceGranted: workbench.isPersistenceGranted,
  };
}

/**
 * 工作台的存储会话：决定这个页面能编辑还是只读，抢编辑锁和写入权编号，读出并修好数据，把模型的改动交给
 * 写入队列；只读时跟着别的页面写的改动重新读，锁空出来或者用户点「在这里编辑」时接管。
 */
export class WorkbenchPersistence {
  private readonly options: PersistenceOptions;
  private readonly storage: WorkbenchStorage | undefined;
  private readonly tracker: ChangeTracker;
  private readonly changes = createChangeNotifier();
  private readonly reloadListeners = new Set<(scope: ReloadScope) => void>();
  private readonly notices = new Map<TabId, TabNotice>();
  private status: PersistenceStatus;
  private loaded: LoadedWorkbench;
  private queue: WriteQueue | undefined;
  private epoch = 0;
  private isClosed = false;

  private constructor(options: PersistenceOptions, storage: WorkbenchStorage | undefined) {
    this.options = options;
    this.storage = storage;
    this.status = { mode: 'read-only', reason: 'other-tab' };
    this.loaded = { list: { canvases: [], activeCanvasId: null }, unreadableCanvasIds: new Set() };
    this.tracker = new ChangeTracker({
      scheduler: options.platform.scheduler,
      onTabNotice: (tabId, notice) => this.setNotice(tabId, notice),
      logError: options.log.error,
    });
  }

  /**
   * 打开存储会话：锁空着就抢过来，在同一个事务里加写入权编号、读出并修好数据、写回修复；锁被别的页面拿着、
   * 或者存储用不了，就只读。返回时 {@link loaded} 就是该显示的工作台。
   */
  static async open(options: PersistenceOptions): Promise<WorkbenchPersistence> {
    const { storage: opening } = options.platform;
    if (opening.status === 'ready') {
      const persistence = new WorkbenchPersistence(options, opening.storage);
      await persistence.start();
      return persistence;
    }
    const persistence = new WorkbenchPersistence(options, undefined);
    if (opening.status !== 'blocked') {
      options.log.error('存储打不开', opening.error);
    }
    persistence.showInMemory(STATUS_BY_OPENING[opening.status]);
    return persistence;
  }

  /** 现在的状况；变了就通知 {@link subscribe} 的监听者。 */
  getStatus(): PersistenceStatus {
    return this.status;
  }

  /** 现在是不是只读：只读时页签模型的改动类命令都被拒掉，什么都不写。 */
  isReadOnly(): boolean {
    return this.status.mode === 'read-only';
  }

  /** 该显示的工作台：画布列表和读不出来的画布。重新读过以后会换。 */
  get workbench(): LoadedWorkbench {
    return this.loaded;
  }

  /** 页签上的小提示；没有时是 `undefined`。 */
  tabNotice(tabId: TabId): TabNotice | undefined {
    return this.notices.get(tabId);
  }

  /** 状况、页签提示变了就调 `listener`；返回取消订阅的函数。 */
  subscribe(listener: () => void): () => void {
    return this.changes.subscribe(listener);
  }

  /** 存储里的数据换了（重新读过）就调 `listener`，由运行时按范围重建模型；返回取消订阅的函数。 */
  onReload(listener: (scope: ReloadScope) => void): () => void {
    this.reloadListeners.add(listener);
    return () => this.reloadListeners.delete(listener);
  }

  /** 一张画布的布局，打开画布时当作画布模型的参数。 */
  layoutOf(canvasId: CanvasId): CanvasLayout {
    return this.tracker.layoutOf(canvasId);
  }

  /** 刚删掉的这张画布还能不能撤销（需求 0196）：内存里留着它的卡和页签内容才能。 */
  canRestoreDeletedCanvas(canvasId: CanvasId): boolean {
    return this.tracker.hasDeletedCanvas(canvasId);
  }

  /** 撤销期过了：丢掉刚删掉的这张画布留在内存里的那一份。 */
  releaseDeletedCanvas(canvasId: CanvasId): void {
    this.tracker.releaseDeletedCanvas(canvasId);
  }

  /**
   * 页签打开时读它存下来的内容：校验、必要时迁移。读不出来的原样进隔离表（编辑时）、页签回到初始状态并标上提示。
   */
  restoreTab(tabId: TabId, model: ModelDefinition): RestoredTabState {
    const restored = restoreTabState(this.tracker.tabStateOf(tabId), model, {
      tabId,
      appVersion: this.options.appVersion,
      now: new Date().toISOString(),
    });
    if (restored.kind === 'reset') {
      this.options.log.warn(
        `页签 ${tabId} 的内容读不出来，回到初始状态：${restored.quarantine.reason}`,
      );
      this.tracker.quarantineTabState(tabId, restored.quarantine);
      this.setNotice(tabId, 'reset');
    }
    return restored;
  }

  /** 变化追踪：运行时把打开的画布列表、画布和页签的模型交给它盯着。 */
  get changeTracker(): ChangeTracker {
    return this.tracker;
  }

  /** 用户点了「在这里编辑」：从别的页面手里抢过编辑锁，重新读一遍存储再转成可编辑。 */
  async takeOver(): Promise<void> {
    if (this.storage === undefined || this.status.mode === 'editing') {
      return;
    }
    const isAcquired = await this.options.platform.editLock.acquire('steal');
    if (isAcquired) {
      await this.becomeEditor();
    }
  }

  /** 把还没写的布局和内容马上写掉；返回的 Promise 在都写进去以后结束。只读时马上结束。 */
  flush(): Promise<void> {
    return this.tracker.flushAll();
  }

  /** 关掉会话：放掉锁，不再听存储和页面的事件。 */
  close(): void {
    this.isClosed = true;
    this.queue?.stop();
    this.options.platform.editLock.release();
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
    await this.readOnlyFromStorage('other-tab');
    this.waitForLock();
  }

  private listenToPlatform(): void {
    const { editLock, lifecycle } = this.options.platform;
    editLock.onLost(() => this.loseEditing());
    lifecycle.onHidden(() => void this.flush());
    lifecycle.onBeforeClose(() => this.flush());
    lifecycle.onRestoredFromCache(() => void this.restoreFromCache());
    this.storage?.onChange((change) => void this.handleStorageChange(change));
    this.storage?.onClosed((reason) => this.handleClosed(reason));
  }

  private repairContext(): RepairContext {
    return {
      appVersion: this.options.appVersion,
      now: new Date().toISOString(),
      firstCanvas: this.options.firstCanvas,
      unreadableCanvas: this.options.unreadableCanvas,
    };
  }

  private async becomeEditor(): Promise<void> {
    const storage = this.storage;
    if (storage === undefined || this.isClosed) {
      return;
    }
    const request = { ...this.repairContext(), stash: storage.readStash() };
    let claimed: ClaimResult;
    try {
      claimed = await storage.update((snapshot) => claimEditor(snapshot, request));
    } catch (error) {
      this.options.log.error('没能拿到编辑权', error);
      this.options.platform.editLock.release();
      await this.readOnlyFromStorage('other-tab');
      this.waitForLock();
      return;
    }
    storage.clearStash();
    this.epoch = claimed.epoch;
    this.queue = new WriteQueue({
      storage,
      scheduler: this.options.platform.scheduler,
      epoch: claimed.epoch,
      onProblem: (problem) => this.setStatus({ mode: 'editing', problem }),
      onEditorLost: () => this.loseEditing(),
      logError: this.options.log.error,
    });
    this.apply(claimed.workbench);
    this.tracker.setSink({
      epoch: claimed.epoch,
      enqueue: (batch) => this.queue?.enqueue(batch),
      afterSaved: (callback) => this.queueAfterSaved(callback),
      flushNow: () => this.queue?.flushNow() ?? Promise.resolve(),
    });
    this.setStatus({ mode: 'editing', problem: null });
    this.emitReload({ kind: 'all' });
    this.afterClaim(claimed);
  }

  private queueAfterSaved(callback: () => void): void {
    if (this.queue === undefined) {
      callback();
      return;
    }
    this.queue.afterSaved(callback);
  }

  private afterClaim(claimed: ClaimResult): void {
    const { workbench } = claimed;
    workbench.problems.forEach((problem) => this.options.log.warn(problem));
    if (workbench.isPersistenceGranted === undefined) {
      void this.requestPersistence();
    }
    if (workbench.isClean) {
      this.options.platform.scheduler.whenIdle(() => void this.sweep(claimed.epoch));
    }
  }

  private async requestPersistence(): Promise<void> {
    const isGranted = await this.storage?.requestPersistence();
    if (isGranted !== undefined && this.status.mode === 'editing') {
      this.tracker.recordPersistenceGrant(isGranted);
    }
  }

  private async sweep(epoch: number): Promise<void> {
    const storage = this.storage;
    if (storage === undefined || this.epoch !== epoch || this.status.mode !== 'editing') {
      return;
    }
    const context = this.repairContext();
    try {
      const count = await storage.update(
        (snapshot) => sweepOrphanTabStates(snapshot, context),
        epoch,
      );
      if (count > 0) {
        this.options.log.warn(`启动清扫：${count} 条没有对应页签的内容进了隔离表`);
      }
    } catch (error) {
      this.options.log.error('启动清扫没做成，下次启动再清', error);
    }
  }

  private loseEditing(): void {
    if (this.status.mode !== 'editing') {
      return;
    }
    this.stopWriting();
    void this.readOnlyFromStorage('other-tab').then(() => this.waitForLock());
  }

  // 不再写：丢掉没写的改动，放掉锁（锁已经被抢走时什么都不做）
  private stopWriting(): void {
    this.queue?.stop();
    this.queue = undefined;
    this.tracker.setSink(undefined);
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

  private async readOnlyFromStorage(reason: ReadOnlyReason): Promise<void> {
    this.setStatus({ mode: 'read-only', reason });
    const workbench = await this.readRepaired();
    if (workbench !== undefined) {
      this.apply(workbench);
      this.emitReload({ kind: 'all' });
    }
  }

  private async readRepaired(): Promise<RepairedWorkbench | undefined> {
    try {
      const snapshot = await this.storage?.read();
      return snapshot === undefined ? undefined : repairWorkbench(snapshot, this.repairContext());
    } catch (error) {
      this.options.log.error('存储读不出来', error);
      return undefined;
    }
  }

  private showInMemory(reason: ReadOnlyReason): void {
    const empty = { meta: undefined, canvases: [], tabStates: [] };
    this.apply(repairWorkbench(empty, this.repairContext()));
    this.setStatus({ mode: 'read-only', reason });
  }

  private apply(workbench: RepairedWorkbench): void {
    this.tracker.load(loadedDataOf(workbench));
    this.loaded = {
      list: { canvases: workbench.canvases, activeCanvasId: workbench.activeCanvasId },
      unreadableCanvasIds: workbench.unreadableCanvasIds,
    };
  }

  private async handleStorageChange(change: StorageChange): Promise<void> {
    if (this.status.mode !== 'read-only' || this.status.reason !== 'other-tab') {
      return;
    }
    const workbench = await this.readRepaired();
    if (workbench === undefined || this.status.mode !== 'read-only') {
      return;
    }
    this.apply(workbench);
    const canvasIds = change.canvasIds.filter(isCanvasId);
    const scope: ReloadScope = change.isMetaChanged
      ? { kind: 'all' }
      : { kind: 'canvases', canvasIds };
    this.emitReload(scope);
  }

  private handleClosed(reason: 'version-change' | 'connection-lost'): void {
    if (reason === 'connection-lost') {
      return;
    }
    this.stopWriting();
    this.setStatus({ mode: 'read-only', reason: 'upgraded-elsewhere' });
  }

  private emitReload(scope: ReloadScope): void {
    this.reloadListeners.forEach((listener) => listener(scope));
  }

  private setStatus(status: PersistenceStatus): void {
    this.status = status;
    this.changes.notify();
  }

  private setNotice(tabId: TabId, notice: TabNotice | null): void {
    if ((this.notices.get(tabId) ?? null) === notice) {
      return;
    }
    if (notice === null) {
      this.notices.delete(tabId);
    } else {
      this.notices.set(tabId, notice);
    }
    this.changes.notify();
  }
}
