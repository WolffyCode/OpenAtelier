import type { StashedWrites } from './platform.ts';
import {
  EMPTY_BATCH,
  mergeBatches,
  type MetaRecord,
  type StoredEntry,
  type StoredSnapshot,
  type WriteBatch,
} from './records.ts';
import { tabIdsOf } from './repair-canvas.ts';
import { epochOf, repairWorkbench, type RepairContext, type RepairedWorkbench } from './repair.ts';

/** 抢编辑权时要用到的：修复的上下文，加上这个页面会话里暂存着的、上次没写进去的改动。 */
export interface ClaimRequest extends RepairContext {
  readonly stash: StashedWrites | undefined;
}

/** 抢到编辑权以后的样子。 */
export interface ClaimResult {
  /** 自己的写入权编号，之后每次写都带上。 */
  readonly epoch: number;
  /** 在抢编辑权的同一个事务里读出、修好的工作台，补回了暂存的改动。 */
  readonly workbench: RepairedWorkbench;
  /** 暂存的改动补回去了没有：中间有别的页面编辑过（编号变了）就不补，免得冲掉别人的改动。 */
  readonly isStashApplied: boolean;
}

function withoutKeys(entries: readonly StoredEntry[], keys: ReadonlySet<string>): StoredEntry[] {
  return entries.filter((entry) => !keys.has(entry.key));
}

function canvasIdOfRaw(value: unknown): unknown {
  return typeof value === 'object' && value !== null && 'canvasId' in value
    ? value.canvasId
    : undefined;
}

/** 把一批改动套到读出来的快照上，得到写完以后读出来会是的样子。 */
function applyToSnapshot(snapshot: StoredSnapshot, batch: WriteBatch): StoredSnapshot {
  const replacedCanvases = new Set([
    ...batch.deleteCanvases,
    ...batch.putCanvases.map((canvas) => canvas.id),
  ]);
  const replacedTabs = new Set([
    ...batch.deleteTabStates,
    ...batch.putTabStates.map((record) => record.tabId),
  ]);
  const clearedCanvases = new Set<unknown>(batch.deleteTabStatesOfCanvases);
  const keptTabStates = withoutKeys(snapshot.tabStates, replacedTabs).filter(
    (entry) => !clearedCanvases.has(canvasIdOfRaw(entry.value)),
  );
  return {
    meta: batch.meta ?? snapshot.meta,
    canvases: [
      ...withoutKeys(snapshot.canvases, replacedCanvases),
      ...batch.putCanvases.map((canvas) => ({ key: canvas.id, value: canvas })),
    ],
    tabStates: [
      ...keptTabStates,
      ...batch.putTabStates.map((record) => ({ key: record.tabId, value: record })),
    ],
  };
}

function metaOf(workbench: RepairedWorkbench, epoch: number): MetaRecord {
  const fromRepairs = workbench.repairs.meta;
  return {
    activeCanvasId: fromRepairs?.activeCanvasId ?? workbench.activeCanvasId,
    canvasOrder: fromRepairs?.canvasOrder ?? workbench.canvases.map((canvas) => canvas.id),
    editorEpoch: epoch,
    isPersistenceGranted: workbench.isPersistenceGranted,
  };
}

/**
 * 抢编辑权的那个事务里做的事（拿到编辑锁以后调）：写入权编号加一；补回暂存的改动；读出整个工作台并修好，
 * 修复连同新编号一起写回去。首次打开时预置的那张画布也在这里写进去。纯函数，交给
 * `WorkbenchStorage.update` 在事务里调。
 */
export function claimEditor(
  snapshot: StoredSnapshot,
  request: ClaimRequest,
): { batch: WriteBatch; result: ClaimResult } {
  const previousEpoch = epochOf(snapshot.meta);
  const epoch = previousEpoch + 1;
  const { stash } = request;
  const isStashApplied = stash !== undefined && stash.epoch === previousEpoch;
  const stashBatch = isStashApplied ? stash.batch : EMPTY_BATCH;
  const workbench = repairWorkbench(applyToSnapshot(snapshot, stashBatch), request);
  const batch = mergeBatches([
    stashBatch,
    workbench.repairs,
    { ...EMPTY_BATCH, meta: metaOf(workbench, epoch) },
  ]);
  return { batch, result: { epoch, workbench, isStashApplied } };
}

/**
 * 启动清扫：`tabStates` 里没有对应页签的记录（异常退出留下的零碎）先进隔离表再删掉。只在所有记录都原样
 * 通过校验时清，否则什么都不做——修过的数据里，页签可能只是暂时对不上。返回清掉了几条。
 */
export function sweepOrphanTabStates(
  snapshot: StoredSnapshot,
  context: RepairContext,
): { batch: WriteBatch; result: number } {
  const workbench = repairWorkbench(snapshot, context);
  if (snapshot.meta === undefined || !workbench.isClean) {
    return { batch: EMPTY_BATCH, result: 0 };
  }
  const tabIds = new Set<string>([...workbench.layouts.values()].flatMap(tabIdsOf));
  const orphans = snapshot.tabStates.filter((entry) => !tabIds.has(entry.key));
  const batch: WriteBatch = {
    ...EMPTY_BATCH,
    quarantine: orphans.map((entry) => ({
      store: 'tabStates',
      key: entry.key,
      raw: entry.value,
      reason: '启动清扫：没有对应的页签',
      at: context.now,
      appVersion: context.appVersion,
    })),
    deleteTabStates: orphans.map((entry) => entry.key),
  };
  return { batch, result: orphans.length };
}
