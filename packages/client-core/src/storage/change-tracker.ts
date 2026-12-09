import type { CanvasId, ModelDefinition, TabId } from '@openatelier/sdk';
import type { CanvasListState, CanvasSummary } from '../models/canvas-list-model.ts';
import type { CanvasState } from '../models/canvas-state.ts';
import type { ModelInstance } from '../models/model-instance.ts';
import type { Scheduler } from './platform.ts';
import {
  EMPTY_BATCH,
  type CanvasRecord,
  type MetaRecord,
  tabStateRecordSchema,
  type QuarantineRecord,
  type TabStateRecord,
  type WriteBatch,
} from './records.ts';
import { EMPTY_CANVAS_LAYOUT, type CanvasLayout } from './repair-canvas.ts';
import { tabStateRecordOf } from './tab-state.ts';

/** 页签内容状态变化后多久写一次。 */
export const TAB_STATE_DEBOUNCE_MS = 300;

/** 写到哪：编辑时是写入队列，只读时没有。 */
export interface ChangeSink {
  /** 自己的写入权编号，写 `meta` 时填进去。 */
  readonly epoch: number;
  enqueue(batch: WriteBatch): void;
  afterSaved(callback: () => void): void;
  flushNow(): Promise<void>;
}

/** 页签上的小提示：内容读不出来、回到了初始状态；或者内容这次没能存下来。 */
export type TabNotice = 'reset' | 'snapshot-failed';

/** {@link ChangeTracker} 要用的东西。 */
export interface ChangeTrackerOptions {
  readonly scheduler: Scheduler;
  readonly onTabNotice: (tabId: TabId, notice: TabNotice | null) => void;
  readonly logError: (message: string, error: unknown) => void;
}

/** 从存储里读出来、修好的数据：交给 {@link ChangeTracker.load}。 */
export interface LoadedData {
  readonly list: CanvasListState;
  readonly isPersistenceGranted: boolean | undefined;
  readonly layouts: ReadonlyMap<CanvasId, CanvasLayout>;
  readonly tabStates: ReadonlyMap<string, unknown>;
}

/** 刚删掉的一张画布在内存里留下的：布局和页签内容，撤销删除时原样写回去（需求 0196）。 */
interface DeletedCanvas {
  readonly layout: CanvasLayout | undefined;
  readonly tabStates: ReadonlyMap<string, unknown>;
}

interface TrackedTab {
  readonly canvasId: CanvasId;
  readonly flush: () => void;
  readonly cancel: () => void;
}

function contentTabIdsOf(state: CanvasState | undefined): Set<TabId> {
  const cards = state?.cards ?? [];
  return new Set(
    cards.flatMap((card) => card.tabs.flatMap((tab) => (tab.kind === 'content' ? [tab.id] : []))),
  );
}

function isSameSummary(first: CanvasSummary, second: CanvasSummary): boolean {
  return first.name === second.name && first.icon === second.icon;
}

function isSameOrder(previous: CanvasListState, next: CanvasListState): boolean {
  const isSameLength = previous.canvases.length === next.canvases.length;
  const isSameIds = previous.canvases.every(
    (canvas, index) => next.canvases[index]?.id === canvas.id,
  );
  return isSameLength && isSameIds && previous.activeCanvasId === next.activeCanvasId;
}

/**
 * 盯着工作台的模型，把改动变成要写的记录：画布列表的改动马上写；画布命令改的布局合到下一帧一起写；
 * 页签内容状态变化后约 300 毫秒写一次。关页签、关卡片时，布局和页签内容的删除在同一批里；删画布时，
 * `meta`、画布记录和它的页签内容在同一批里。只读时只跟着记布局，什么都不写。
 */
export class ChangeTracker {
  private readonly options: ChangeTrackerOptions;
  private sink: ChangeSink | undefined;
  private list: CanvasListState = { canvases: [], activeCanvasId: null };
  private isPersistenceGranted: boolean | undefined;
  private readonly layouts = new Map<CanvasId, CanvasLayout>();
  private readonly tabStates = new Map<string, unknown>();
  private readonly canvasBaselines = new Map<CanvasId, CanvasState>();
  private readonly trackedTabs = new Map<TabId, TrackedTab>();
  private readonly dirtyCanvases = new Set<CanvasId>();
  private readonly pendingTabDeletes = new Set<TabId>();
  // 删画布不弹确认、改成能撤销（需求 0196）：存储里马上删掉，内存里留一份；撤销期过了界面让它丢掉，重新读存储时也丢掉
  private readonly deletedCanvases = new Map<CanvasId, DeletedCanvas>();
  private readonly frameWaiters: (() => void)[] = [];
  private cancelFrame: (() => void) | undefined;

  constructor(options: ChangeTrackerOptions) {
    this.options = options;
  }

  /** 换上从存储里读出来的数据，作为「已经存下来的样子」；没写的改动都丢掉。 */
  load(data: LoadedData): void {
    this.dropUnwritten();
    this.deletedCanvases.clear();
    this.list = data.list;
    this.isPersistenceGranted = data.isPersistenceGranted;
    this.layouts.clear();
    data.layouts.forEach((layout, canvasId) => this.layouts.set(canvasId, layout));
    this.tabStates.clear();
    data.tabStates.forEach((record, tabId) => this.tabStates.set(tabId, record));
  }

  /** 编辑时交给写入队列；只读时给 `undefined`，从此什么都不写，没写的改动都丢掉。 */
  setSink(sink: ChangeSink | undefined): void {
    if (sink === undefined) {
      this.dropUnwritten();
    }
    this.sink = sink;
  }

  /** 一张画布的布局：打开画布时当作画布模型的参数；没有记录的画布是空的。 */
  layoutOf(canvasId: CanvasId): CanvasLayout {
    return this.layouts.get(canvasId) ?? EMPTY_CANVAS_LAYOUT;
  }

  /** 这张画布刚删掉、内存里还留着它的那一份，能撤销。别的页面接管编辑、重新读过存储以后就没了。 */
  hasDeletedCanvas(canvasId: CanvasId): boolean {
    return this.deletedCanvases.has(canvasId);
  }

  /** 不再撤销这张画布：丢掉内存里留的那一份（对话这类页签内容大，撤销期一过就不白占着）。 */
  releaseDeletedCanvas(canvasId: CanvasId): void {
    this.deletedCanvases.delete(canvasId);
  }

  /** 一个页签存下来的原始内容；没有时是 `undefined`。 */
  tabStateOf(tabId: TabId): unknown {
    return this.tabStates.get(tabId);
  }

  /** 页签的内容读不出来：原样放进隔离表、从存储里删掉（编辑时），本地也不再留着，页签回到初始状态。 */
  quarantineTabState(tabId: TabId, quarantine: QuarantineRecord): void {
    this.tabStates.delete(tabId);
    this.sink?.enqueue({ ...EMPTY_BATCH, quarantine: [quarantine], deleteTabStates: [tabId] });
  }

  /** 写一批不归哪个模型管的改动（启动时的修复、首次打开的申请结果）。只读时什么都不做。 */
  write(batch: WriteBatch): void {
    this.sink?.enqueue(batch);
  }

  /** 画布列表模型的状态变了。 */
  handleListChange(next: CanvasListState): void {
    const previous = this.list;
    this.list = next;
    const sink = this.sink;
    if (sink === undefined) {
      return;
    }
    const nextIds = new Set(next.canvases.map((canvas) => canvas.id));
    const deleted = previous.canvases
      .filter((canvas) => !nextIds.has(canvas.id))
      .map((each) => each.id);
    deleted.forEach((canvasId) => this.forgetCanvas(canvasId));
    const previousById = new Map(previous.canvases.map((canvas) => [canvas.id, canvas]));
    const added = next.canvases.filter((canvas) => !previousById.has(canvas.id));
    const restoredTabStates = added.flatMap((canvas) => this.restoreDeletedCanvas(canvas.id));
    const changed = next.canvases.filter((canvas) => {
      const before = previousById.get(canvas.id);
      return before === undefined || !isSameSummary(before, canvas);
    });
    sink.enqueue({
      ...EMPTY_BATCH,
      meta: isSameOrder(previous, next) ? undefined : this.metaOf(sink.epoch),
      putCanvases: changed.map((canvas) => this.recordOf(canvas)),
      deleteCanvases: deleted,
      putTabStates: restoredTabStates,
      deleteTabStatesOfCanvases: deleted,
    });
  }

  /** 现在的画布列表写成一条 `meta`。 */
  metaOf(epoch: number): MetaRecord {
    return {
      activeCanvasId: this.list.activeCanvasId,
      canvasOrder: this.list.canvases.map((canvas) => canvas.id),
      editorEpoch: epoch,
      isPersistenceGranted: this.isPersistenceGranted,
    };
  }

  /** 记下申请长期保存的结果，跟画布列表一起写进 `meta`。只读时只记在内存里。 */
  recordPersistenceGrant(isGranted: boolean): void {
    this.isPersistenceGranted = isGranted;
    const sink = this.sink;
    sink?.enqueue({ ...EMPTY_BATCH, meta: this.metaOf(sink.epoch) });
  }

  /** 开始盯一张打开了的画布的模型；返回不再盯的函数。 */
  trackCanvas(canvasId: CanvasId, model: ModelInstance<CanvasState>): () => void {
    this.canvasBaselines.set(canvasId, model.getState());
    const unsubscribe = model.subscribe(() => this.handleCanvasChange(canvasId, model.getState()));
    return () => {
      unsubscribe();
      this.canvasBaselines.delete(canvasId);
    };
  }

  /**
   * 开始盯一个页签的模型：状态变化后约 300 毫秒存一次。模型不存内容时什么都不做。
   * 返回不再盯的函数：`shouldFlush` 为真时先把还没触发的那次存掉（页签的模型要重建时），否则直接扔掉（页签关了）。
   */
  trackTab(
    location: { readonly canvasId: CanvasId; readonly tabId: TabId },
    model: ModelInstance,
    definition: ModelDefinition,
  ): (options: { readonly shouldFlush: boolean }) => void {
    if (definition.persisted === undefined) {
      return () => undefined;
    }
    let cancelTimer: (() => void) | undefined;
    const save = (): void => {
      cancelTimer?.();
      cancelTimer = undefined;
      this.saveTab(location, () =>
        tabStateRecordOf({ ...location, model: definition, snapshot: model.snapshot() }),
      );
    };
    const tracked: TrackedTab = {
      canvasId: location.canvasId,
      flush: () => (cancelTimer === undefined ? undefined : save()),
      cancel: () => {
        cancelTimer?.();
        cancelTimer = undefined;
      },
    };
    this.trackedTabs.set(location.tabId, tracked);
    const unsubscribe = model.subscribe(() => {
      cancelTimer?.();
      cancelTimer = this.options.scheduler.afterDelay(TAB_STATE_DEBOUNCE_MS, save);
    });
    return ({ shouldFlush }) => {
      unsubscribe();
      if (shouldFlush) {
        tracked.flush();
      }
      tracked.cancel();
      this.trackedTabs.delete(location.tabId);
    };
  }

  /** 现在排着的改动都写进去以后调 `callback`；只读时马上调。 */
  afterSaved(callback: () => void): void {
    if (this.sink === undefined) {
      void Promise.resolve().then(callback);
      return;
    }
    if (this.cancelFrame !== undefined) {
      this.frameWaiters.push(callback);
      return;
    }
    this.sink.afterSaved(callback);
  }

  /** 不等防抖和下一帧，把没写的布局和内容马上写掉；返回的 Promise 在都写进去以后结束。只读时马上结束。 */
  flushAll(): Promise<void> {
    if (this.sink === undefined) {
      return Promise.resolve();
    }
    this.trackedTabs.forEach((tracked) => tracked.flush());
    this.cancelFrame?.();
    this.writeDirtyCanvases();
    return this.sink.flushNow();
  }

  private saveTab(
    location: { readonly canvasId: CanvasId; readonly tabId: TabId },
    takeRecord: () => ReturnType<typeof tabStateRecordOf>,
  ): void {
    const sink = this.sink;
    if (sink === undefined) {
      return;
    }
    try {
      const record = takeRecord();
      this.tabStates.set(location.tabId, record);
      sink.enqueue({ ...EMPTY_BATCH, putTabStates: [record] });
      this.options.onTabNotice(location.tabId, null);
    } catch (error) {
      this.options.logError(`页签 ${location.tabId} 的内容这次没能存下来`, error);
      this.options.onTabNotice(location.tabId, 'snapshot-failed');
    }
  }

  private handleCanvasChange(canvasId: CanvasId, next: CanvasState): void {
    const previous = this.canvasBaselines.get(canvasId);
    this.canvasBaselines.set(canvasId, next);
    const isLayoutSame =
      previous?.cards === next.cards &&
      previous.camera === next.camera &&
      previous.groupCards === next.groupCards;
    if (isLayoutSame) {
      return;
    }
    this.layouts.set(canvasId, {
      camera: next.camera,
      cards: next.cards,
      groupCards: next.groupCards,
    });
    const remaining = contentTabIdsOf(next);
    const removed = [...contentTabIdsOf(previous)].filter((tabId) => !remaining.has(tabId));
    for (const tabId of removed) {
      // 先取消它还没触发的防抖写入，删除跟这次布局在同一个事务里写
      this.trackedTabs.get(tabId)?.cancel();
      this.tabStates.delete(tabId);
      this.pendingTabDeletes.add(tabId);
    }
    if (this.sink === undefined) {
      this.pendingTabDeletes.clear();
      return;
    }
    this.dirtyCanvases.add(canvasId);
    this.cancelFrame ??= this.options.scheduler.nextFrame(() => {
      this.cancelFrame = undefined;
      this.writeDirtyCanvases();
    });
  }

  private writeDirtyCanvases(): void {
    this.cancelFrame = undefined;
    const summaries = new Map(this.list.canvases.map((canvas) => [canvas.id, canvas]));
    const records = [...this.dirtyCanvases].flatMap((canvasId) => {
      const summary = summaries.get(canvasId);
      return summary === undefined ? [] : [this.recordOf(summary)];
    });
    const batch = {
      ...EMPTY_BATCH,
      putCanvases: records,
      deleteTabStates: [...this.pendingTabDeletes],
    };
    this.dirtyCanvases.clear();
    this.pendingTabDeletes.clear();
    this.sink?.enqueue(batch);
    const waiters = this.frameWaiters.splice(0);
    waiters.forEach((waiter) => this.afterSaved(waiter));
  }

  private recordOf(summary: CanvasSummary): CanvasRecord {
    return { ...summary, ...this.layoutOf(summary.id) };
  }

  // 删掉的画布：还没触发的页签内容先存进内存（存储那头跟着这次删除一起删掉），再整张记进 deletedCanvases
  private forgetCanvas(canvasId: CanvasId): void {
    this.trackedTabs.forEach((tracked) => {
      if (tracked.canvasId === canvasId) {
        tracked.flush();
        tracked.cancel();
      }
    });
    const tabStates = new Map<string, unknown>();
    for (const [tabId, record] of this.tabStates) {
      const isOnCanvas =
        typeof record === 'object' &&
        record !== null &&
        'canvasId' in record &&
        record.canvasId === canvasId;
      if (isOnCanvas) {
        tabStates.set(tabId, record);
        this.tabStates.delete(tabId);
      }
    }
    this.deletedCanvases.set(canvasId, { layout: this.layouts.get(canvasId), tabStates });
    this.layouts.delete(canvasId);
    this.dirtyCanvases.delete(canvasId);
  }

  /** 撤销删除：刚删掉的这张画布的布局和页签内容放回内存，返回要写回存储的页签内容；不是刚删掉的什么都不做。 */
  private restoreDeletedCanvas(canvasId: CanvasId): TabStateRecord[] {
    const deleted = this.deletedCanvases.get(canvasId);
    if (deleted === undefined) {
      return [];
    }
    this.deletedCanvases.delete(canvasId);
    if (deleted.layout !== undefined) {
      this.layouts.set(canvasId, deleted.layout);
    }
    const records: TabStateRecord[] = [];
    deleted.tabStates.forEach((record, tabId) => {
      this.tabStates.set(tabId, record);
      const parsed = tabStateRecordSchema.safeParse(record);
      if (parsed.success) {
        records.push(parsed.data);
      }
    });
    return records;
  }

  private dropUnwritten(): void {
    this.cancelFrame?.();
    this.cancelFrame = undefined;
    this.dirtyCanvases.clear();
    this.pendingTabDeletes.clear();
    this.trackedTabs.forEach((tracked) => tracked.cancel());
    const waiters = this.frameWaiters.splice(0);
    waiters.forEach((waiter) => waiter());
  }
}
