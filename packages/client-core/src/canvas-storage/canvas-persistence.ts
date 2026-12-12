import { createChangeNotifier } from '@openatelier/sdk';
import type { CanvasId, ModelDefinition, TabId } from '@openatelier/sdk';
import type { CanvasListState } from '../models/canvas-list-model.ts';
import type { Scheduler } from '../storage/platform.ts';
import type {
  PartitionChange,
  StoragePartition,
  StorageSession,
} from '../storage/storage-session.ts';
import { loadCanvas, sweepOrphanTabStates } from './canvas-load.ts';
import { partitionBatchOf, reloadScopeOf, type ReloadScope } from './canvas-records.ts';
import { ChangeTracker, type ChangeSink, type TabNotice } from './change-tracker.ts';
import type { CanvasLayout } from './repair-canvas.ts';
import { type RepairContext, type RepairedWorkbench } from './repair.ts';
import { restoreTabState, type RestoredTabState } from './tab-state.ts';

/** {@link CanvasPersistence.open} 的参数。 */
export interface CanvasPersistenceOptions {
  /** 内核的存储会话：能不能编辑看它。 */
  readonly session: Pick<StorageSession, 'isReadOnly' | 'subscribe'>;
  /** 画布的分区：读写都经它。 */
  readonly partition: StoragePartition;
  readonly scheduler: Scheduler;
  readonly firstCanvas: RepairContext['firstCanvas'];
  readonly unreadableCanvas: RepairContext['unreadableCanvas'];
  readonly log: {
    readonly warn: (message: string) => void;
    readonly error: (message: string, error: unknown) => void;
  };
}

/** 工作台从存储里读出来的样子：画布列表模型的参数、读不出来的画布。 */
export interface LoadedWorkbench {
  readonly list: CanvasListState;
  readonly unreadableCanvasIds: ReadonlySet<CanvasId>;
}

/**
 * 画布在存储里的那一半（需求 0281 从工作台存储会话里分出来）：从画布分区读出并修好画布列表、画布、页签内容，把画布和页签
 * 模型的改动变成一批批写入交给分区；内核说要重新读（拿到编辑权、换成只读、别的窗口写了）就重新读、按范围叫运行时重建。
 * 编辑锁、写入权编号、写入队列归内核的 {@link StorageSession}。
 */
export class CanvasPersistence {
  private readonly options: CanvasPersistenceOptions;
  private readonly tracker: ChangeTracker;
  private readonly changes = createChangeNotifier();
  private readonly reloadListeners = new Set<(scope: ReloadScope) => void>();
  private readonly notices = new Map<TabId, TabNotice>();
  private loaded: LoadedWorkbench = {
    list: { canvases: [], activeCanvasId: null },
    unreadableCanvasIds: new Set(),
  };
  private isWriting = false;

  private constructor(options: CanvasPersistenceOptions) {
    this.options = options;
    this.tracker = new ChangeTracker({
      scheduler: options.scheduler,
      onTabNotice: (tabId, notice) => this.setNotice(tabId, notice),
      logError: options.log.error,
    });
  }

  /** 读出画布分区；返回时 {@link workbench} 就是该显示的工作台。 */
  static async open(options: CanvasPersistenceOptions): Promise<CanvasPersistence> {
    const persistence = new CanvasPersistence(options);
    await persistence.start();
    return persistence;
  }

  /**
   * 现在是不是只读：只读时页签模型的改动类命令都被拒掉，什么都不写。会话拿到编辑权以后，要等画布按存储重读完才算能编辑
   * （需求 0281 一审 S1）：不然重读之前的改动进了写入队列，重读回来按存储重建模型时就丢了。
   */
  isReadOnly(): boolean {
    return !this.isWriting;
  }

  /** 该显示的工作台：画布列表和读不出来的画布。重新读过以后会换。 */
  get workbench(): LoadedWorkbench {
    return this.loaded;
  }

  /** 页签上的小提示；没有时是 `undefined`。 */
  tabNotice(tabId: TabId): TabNotice | undefined {
    return this.notices.get(tabId);
  }

  /** 页签提示、能不能编辑变了就调 `listener`；返回取消订阅的函数。 */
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
    const restored = restoreTabState(this.tracker.tabStateOf(tabId), model, { tabId });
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

  /** 把还没写的布局和内容马上写掉；返回的 Promise 在都写进去以后结束。只读时马上结束。 */
  flush(): Promise<void> {
    return this.tracker.flushAll();
  }

  private async start(): Promise<void> {
    const { partition, session } = this.options;
    partition.onReload((change) => void this.reload(change));
    partition.onFlush(() => this.flush());
    // 会话转成只读马上停写；转成能编辑要等这一轮重读完（见 load）
    session.subscribe(() => {
      if (session.isReadOnly()) {
        this.setWriting(false);
      }
    });
    await this.load();
  }

  // 能编辑时改动交给分区，只读时不写、没写的丢掉
  private setWriting(isWriting: boolean): void {
    if (isWriting === this.isWriting) {
      return;
    }
    this.isWriting = isWriting;
    this.tracker.setSink(isWriting ? this.sinkOf(this.options.partition) : undefined);
    this.changes.notify();
  }

  private sinkOf(partition: StoragePartition): ChangeSink {
    return {
      enqueue: (batch) => partition.write(partitionBatchOf(batch)),
      afterSaved: (callback) => partition.afterSaved(callback),
      flushNow: () => partition.flush(),
    };
  }

  private repairContext(): RepairContext {
    return {
      firstCanvas: this.options.firstCanvas,
      unreadableCanvas: this.options.unreadableCanvas,
    };
  }

  // 读出、修好、换上；读不出来时留着原来的，返回 false
  private async load(): Promise<boolean> {
    const context = this.repairContext();
    let workbench: RepairedWorkbench;
    try {
      workbench = await this.options.partition.load((snapshot) => loadCanvas(snapshot, context));
    } catch (error) {
      this.options.log.error('存储读不出来', error);
      return false;
    }
    this.apply(workbench);
    this.setWriting(!this.options.session.isReadOnly());
    if (this.isWriting) {
      workbench.problems.forEach((problem) => this.options.log.warn(problem));
      if (workbench.isClean) {
        this.options.scheduler.whenIdle(() => void this.sweep());
      }
    }
    return true;
  }

  private async reload(change: PartitionChange): Promise<void> {
    if (await this.load()) {
      const scope = reloadScopeOf(change);
      this.reloadListeners.forEach((listener) => listener(scope));
    }
  }

  private async sweep(): Promise<void> {
    if (!this.isWriting) {
      return;
    }
    const context = this.repairContext();
    try {
      const count = await this.options.partition.update((snapshot) =>
        sweepOrphanTabStates(snapshot, context),
      );
      if (count > 0) {
        this.options.log.warn(`启动清扫：${count} 条没有对应页签的内容进了隔离表`);
      }
    } catch (error) {
      this.options.log.error('启动清扫没做成，下次启动再清', error);
    }
  }

  private apply(workbench: RepairedWorkbench): void {
    this.tracker.load({
      list: { canvases: workbench.canvases, activeCanvasId: workbench.activeCanvasId },
      layouts: workbench.layouts,
      tabStates: workbench.tabStates,
    });
    this.loaded = {
      list: { canvases: workbench.canvases, activeCanvasId: workbench.activeCanvasId },
      unreadableCanvasIds: workbench.unreadableCanvasIds,
    };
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
