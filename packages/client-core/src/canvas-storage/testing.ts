// 测试用：内存存储里画布分区的样子（需求 0281），测试照画布的三类记录读、写
import type { MemoryStorageHub } from '../storage/memory-platform.ts';
import { partitionOf } from '../storage/records.ts';
import {
  CANVAS_COLLECTIONS,
  CANVAS_LIST_KEY,
  CANVAS_PARTITION,
  canvasSnapshotOf,
  type CanvasSnapshot,
} from './canvas-records.ts';

/** 存储里画布分区现在的样子。 */
export function canvasView(hub: MemoryStorageHub): CanvasSnapshot {
  return canvasSnapshotOf(partitionOf(hub.read(), CANVAS_PARTITION));
}

function groupOf(value: unknown): string | undefined {
  const canvasId =
    typeof value === 'object' && value !== null && 'canvasId' in value ? value.canvasId : undefined;
  return typeof canvasId === 'string' ? canvasId : undefined;
}

/** 不经核对直接把画布分区写成要的样子：给了 `list` 就换掉列表那一条，画布、页签内容逐条写进去（页签内容按它的画布记组）。 */
export function seedCanvas(hub: MemoryStorageHub, snapshot: Partial<CanvasSnapshot>): void {
  const partition = CANVAS_PARTITION;
  const { list, canvases, tabStates } = CANVAS_COLLECTIONS;
  hub.seed({
    records: [
      ...('list' in snapshot
        ? [{ partition, collection: list, key: CANVAS_LIST_KEY, value: snapshot.list }]
        : []),
      ...(snapshot.canvases ?? []).map((entry) => ({ partition, collection: canvases, ...entry })),
      ...(snapshot.tabStates ?? []).map((entry) => ({
        partition,
        collection: tabStates,
        group: groupOf(entry.value),
        ...entry,
      })),
    ],
  });
}
