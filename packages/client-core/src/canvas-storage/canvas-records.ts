import { canvasIdSchema, isCanvasId, tabIdSchema } from '@openatelier/sdk';
import type { CanvasId, CardId, JsonValue, TabId } from '@openatelier/sdk';
import { z } from 'zod';
import type { Camera } from '../layout/world.ts';
import { cameraSchema, type CardState } from '../models/canvas-state.ts';
import { entriesOf, type PartitionBatch, type PartitionSnapshot } from '../storage/records.ts';
import type { PartitionChange } from '../storage/storage-session.ts';

// 画布在存储里的格式（需求 0281 从内核里分出来）：画布记在 `canvas` 分区下，分三类——画布列表（一条）、画布、页签内容。
// 页签内容按画布记组，删画布时按组一起删。编辑锁、写入权编号、写入队列归内核，这里只管记录长什么样

/** 画布的分区：担 `canvas` 角色的那一方的，按角色名不按插件 id（画布从壳子搬进插件时数据不丢）。 */
export const CANVAS_PARTITION = 'canvas';

/** 三类记录的名字。 */
export const CANVAS_COLLECTIONS = {
  list: 'list',
  canvases: 'canvases',
  tabStates: 'tabStates',
} as const;

/** 画布的一类记录，见 {@link CANVAS_COLLECTIONS}。 */
export type CanvasCollection = (typeof CANVAS_COLLECTIONS)[keyof typeof CANVAS_COLLECTIONS];

/** 画布列表那一条的 key。 */
export const CANVAS_LIST_KEY = 'main';

/**
 * 画布列表那一条：画布的顺序、当前是哪张画布。一张画布都没有时 `activeCanvasId` 是 `null`（需求 0009）。
 */
export interface CanvasListRecord {
  readonly activeCanvasId: CanvasId | null;
  readonly canvasOrder: readonly CanvasId[];
}

/**
 * `canvases` 表的一条：一张画布的名字、图标、镜头和卡片。名字和图标归画布记录自己，
 * 画布列表那一条坏了也能完整重建画布列表。卡片和页签的结构就是画布模型的状态（{@link CardState}），
 * 跳转规则、已固定的目标都在页签上。
 */
export interface CanvasRecord {
  readonly id: CanvasId;
  readonly name: string;
  readonly icon: string;
  readonly camera: Camera;
  readonly cards: readonly CardState[];
  /** 「新增后固定」各组固定住的卡（需求 0150）。 */
  readonly groupCards: Readonly<Record<string, CardId>>;
}

/** `tabStates` 表的一条：一个内容页签存下来的内容。 */
export interface TabStateRecord {
  readonly tabId: TabId;
  /** 页签所在的画布；删画布时按它一起删。 */
  readonly canvasId: CanvasId;
  readonly component: string;
  /** 写的时候组件的 `persistedVersion`。 */
  readonly version: number;
  /** 模型 `snapshot()` 的结果。 */
  readonly state: JsonValue;
}

/** 要进隔离表的一条：哪一类、key、原样的值、为什么；时间、程序版本由内核填。 */
export interface CanvasQuarantine {
  readonly store: CanvasCollection;
  readonly key: string;
  readonly raw: unknown;
  readonly reason: string;
}

const MIN_PERSISTED_VERSION = 1;

/** 画布列表那一条的 schema。 */
export const canvasListRecordSchema = z.object({
  activeCanvasId: canvasIdSchema.nullable(),
  canvasOrder: z.array(canvasIdSchema),
});

/**
 * 画布记录外面那一层的 schema：卡片先不细看，逐张交给修复去校验，一张卡坏了不连累整张画布。
 */
export const canvasEnvelopeSchema = z.object({
  id: canvasIdSchema,
  name: z.string().min(1),
  icon: z.string().min(1),
  camera: cameraSchema,
  cards: z.array(z.unknown()),
  // 读法见修复：缺了、读不出来都当没固定过，不连累整张画布
  groupCards: z.unknown().optional(),
});

/** 页签内容记录的 schema；`state` 再按组件自己的 `persisted` 校验。 */
export const tabStateRecordSchema = z.object({
  tabId: tabIdSchema,
  canvasId: canvasIdSchema,
  component: z.string().min(1),
  version: z.number().int().min(MIN_PERSISTED_VERSION),
  state: z.json(),
});

/** 存储里的一条原始记录：读出来还没校验，所以值是 `unknown`。 */
export interface StoredEntry {
  readonly key: string;
  readonly value: unknown;
}

/** 画布分区读出来的样子：画布列表那一条（没有是 `undefined`）、画布、页签内容，都还没校验。 */
export interface CanvasSnapshot {
  readonly list: unknown;
  readonly canvases: readonly StoredEntry[];
  readonly tabStates: readonly StoredEntry[];
}

/** 画布这边的一批改动，交给分区时换成分区的一批（{@link partitionBatchOf}）。 */
export interface CanvasBatch {
  /** 整条换掉画布列表；`undefined` 是不动它。 */
  readonly list: CanvasListRecord | undefined;
  readonly putCanvases: readonly CanvasRecord[];
  readonly deleteCanvases: readonly string[];
  readonly putTabStates: readonly TabStateRecord[];
  readonly deleteTabStates: readonly string[];
  /** 按画布删掉这些画布的所有页签内容。 */
  readonly deleteTabStatesOfCanvases: readonly string[];
  /** 先于这一批里的覆盖和删除写进隔离表。 */
  readonly quarantine: readonly CanvasQuarantine[];
}

/** 什么都不写的一批。 */
export const EMPTY_CANVAS_BATCH: CanvasBatch = {
  list: undefined,
  putCanvases: [],
  deleteCanvases: [],
  putTabStates: [],
  deleteTabStates: [],
  deleteTabStatesOfCanvases: [],
  quarantine: [],
};

/** 画布分区读出来的记录按三类摆好。 */
export function canvasSnapshotOf(partition: PartitionSnapshot): CanvasSnapshot {
  const plain = (collection: CanvasCollection) =>
    entriesOf(partition, collection).map(({ key, value }) => ({ key, value }));
  const list = entriesOf(partition, CANVAS_COLLECTIONS.list).find(
    (entry) => entry.key === CANVAS_LIST_KEY,
  );
  return {
    list: list?.value,
    canvases: plain(CANVAS_COLLECTIONS.canvases),
    tabStates: plain(CANVAS_COLLECTIONS.tabStates),
  };
}

/** 画布的一批换成分区的一批：页签内容按画布记组。 */
export function partitionBatchOf(batch: CanvasBatch): PartitionBatch {
  const { list, canvases, tabStates } = CANVAS_COLLECTIONS;
  return {
    put: [
      ...(batch.list === undefined
        ? []
        : [{ collection: list, key: CANVAS_LIST_KEY, value: batch.list }]),
      ...batch.putCanvases.map((record) => ({
        collection: canvases,
        key: record.id,
        value: record,
      })),
      ...batch.putTabStates.map((record) => ({
        collection: tabStates,
        key: record.tabId,
        group: record.canvasId,
        value: record,
      })),
    ],
    delete: [
      ...batch.deleteCanvases.map((key) => ({ collection: canvases, key })),
      ...batch.deleteTabStates.map((key) => ({ collection: tabStates, key })),
    ],
    deleteGroups: batch.deleteTabStatesOfCanvases.map((group) => ({
      collection: tabStates,
      group,
    })),
    quarantine: batch.quarantine.map(({ store, key, raw, reason }) => ({
      collection: store,
      key,
      raw,
      reason,
    })),
  };
}

/** 要整个换掉的范围：整个工作台，或者几张画布。 */
export type ReloadScope =
  { readonly kind: 'all' } | { readonly kind: 'canvases'; readonly canvasIds: readonly CanvasId[] };

/** 别的窗口动到了画布分区的哪些记录：动了画布列表就整个重读，不然只重读动到的画布（页签内容按它记的组算）。 */
export function reloadScopeOf(change: PartitionChange): ReloadScope {
  if (change.kind === 'all') {
    return { kind: 'all' };
  }
  const isListChanged = change.touched.some(
    ({ collection }) => collection === CANVAS_COLLECTIONS.list,
  );
  if (isListChanged) {
    return { kind: 'all' };
  }
  const ids = change.touched.flatMap(({ collection, key, group }) => {
    if (collection === CANVAS_COLLECTIONS.canvases && key !== undefined) {
      return [key];
    }
    return collection === CANVAS_COLLECTIONS.tabStates && group !== undefined ? [group] : [];
  });
  return { kind: 'canvases', canvasIds: [...new Set(ids)].filter(isCanvasId) };
}
