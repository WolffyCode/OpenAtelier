import {
  EMPTY_PARTITION_BATCH,
  type PartitionBatch,
  type PartitionSnapshot,
} from '../storage/records.ts';
import {
  canvasSnapshotOf,
  EMPTY_CANVAS_BATCH,
  partitionBatchOf,
  type CanvasBatch,
} from './canvas-records.ts';
import { tabIdsOf } from './repair-canvas.ts';
import { repairWorkbench, type RepairContext, type RepairedWorkbench } from './repair.ts';

/**
 * 读画布分区（需求 0281）：读出整个工作台并修好，要写回的修复换成分区的一批。能编辑时内核在核对写入权编号的同一个事务里
 * 写回去；首次打开时预置的那张画布也在这里写进去。纯函数，交给 `StoragePartition.load`。
 */
export function loadCanvas(
  snapshot: PartitionSnapshot,
  context: RepairContext,
): { batch: PartitionBatch; result: RepairedWorkbench } {
  const workbench = repairWorkbench(canvasSnapshotOf(snapshot), context);
  return { batch: partitionBatchOf(workbench.repairs), result: workbench };
}

/**
 * 启动清扫：页签内容里没有对应页签的记录（异常退出留下的零碎）先进隔离表再删掉。只在所有记录都原样
 * 通过校验时清，否则什么都不做——修过的数据里，页签可能只是暂时对不上。返回清掉了几条。
 */
export function sweepOrphanTabStates(
  snapshot: PartitionSnapshot,
  context: RepairContext,
): { batch: PartitionBatch; result: number } {
  const canvasSnapshot = canvasSnapshotOf(snapshot);
  const workbench = repairWorkbench(canvasSnapshot, context);
  if (canvasSnapshot.list === undefined || !workbench.isClean) {
    return { batch: EMPTY_PARTITION_BATCH, result: 0 };
  }
  const tabIds = new Set<string>([...workbench.layouts.values()].flatMap(tabIdsOf));
  const orphans = canvasSnapshot.tabStates.filter((entry) => !tabIds.has(entry.key));
  const batch: CanvasBatch = {
    ...EMPTY_CANVAS_BATCH,
    quarantine: orphans.map((entry) => ({
      store: 'tabStates',
      key: entry.key,
      raw: entry.value,
      reason: '启动清扫：没有对应的页签',
    })),
    deleteTabStates: orphans.map((entry) => entry.key),
  };
  return { batch: partitionBatchOf(batch), result: orphans.length };
}
