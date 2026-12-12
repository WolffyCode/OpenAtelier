import { z } from 'zod';

// 工作台本地存储的记录（需求 0281）：内核只管机制，记录按分区存，分区是界面角色名（内核里不写插件 id）。每条记录记在
// 「分区 · 类别 · key」下，可选记一个组（同一个组的能一次删掉）；值是什么、坏了怎么修，由分区的主人自己定。

/**
 * 工作台的 IndexedDB 数据库名。每个页面来源（Mac 客户端是应用自己的数据目录）一份。
 * 卡片改成世界坐标时（需求 0186）换过名字；记录改成按分区存（需求 0281）只加格式号，不换名字：「回到上一个版本」
 * 按格式号提示画布会清空，换名字的话旧库还留着，提示就跟实际对不上。
 */
export const WORKBENCH_DATABASE = 'openatelier-canvas';

/** 三张表的名字。 */
export const STORE_NAMES = {
  meta: 'meta',
  records: 'records',
  quarantine: 'quarantine',
} as const;

/** `meta` 表里那唯一一条记录的 key。 */
export const META_KEY = 'main';

/** `records` 表上按组查的索引名：`[分区, 类别, 组]`。 */
export const RECORDS_BY_GROUP = 'group';

/** `meta` 表的那一条：写入权编号、长期保存申请的结果。归内核。 */
export interface MetaRecord {
  /** 写入权编号：拿到编辑权的页面把它加一并记下自己的，之后每次写都先核对。 */
  readonly editorEpoch: number;
  /** 首次打开时申请长期保存（`navigator.storage.persist()`）的结果；还没申请过时没有这一项。 */
  readonly isPersistenceGranted?: boolean | undefined;
}

/** `records` 表的一条：哪个分区、哪一类、key，可选的组，值原样存。 */
export interface StoredRecord {
  readonly partition: string;
  readonly collection: string;
  readonly key: string;
  readonly group?: string | undefined;
  readonly value: unknown;
}

/** `quarantine` 表的一条：要覆盖或删掉的数据，先原样拷进来。这张表只进不出。 */
export interface QuarantineRecord {
  readonly partition: string;
  readonly collection: string;
  readonly key: string;
  readonly raw: unknown;
  /** 为什么进来：读不出来、清扫…… */
  readonly reason: string;
  /** ISO 8601 时间。 */
  readonly at: string;
  /** 当时的程序版本。 */
  readonly appVersion: string;
}

/** 跨表一致的一次读：`meta` 那一条（没有是 `undefined`）和全部记录，值都还没校验。 */
export interface StoredSnapshot {
  readonly meta: unknown;
  readonly records: readonly StoredRecord[];
}

/** 一个分区里的一条：读出来还没校验。 */
export interface PartitionEntry {
  readonly key: string;
  readonly group?: string | undefined;
  readonly value: unknown;
}

/** 一个分区读出来的样子：类别 → 这一类的记录；没有记录的类别不在里面。 */
export type PartitionSnapshot = Readonly<Record<string, readonly PartitionEntry[]>>;

/** 分区里的一条记录在哪：类别和 key。 */
interface PartitionRef {
  readonly collection: string;
  readonly key: string;
}

/** 分区的主人交给内核的一批改动；隔离的时间、程序版本、分区名由内核填。 */
export interface PartitionBatch {
  readonly put: readonly (PartitionRef & { readonly group?: string; readonly value: unknown })[];
  readonly delete: readonly PartitionRef[];
  /** 按组删：这一类里记在这些组下的都删掉。 */
  readonly deleteGroups: readonly { readonly collection: string; readonly group: string }[];
  /** 先于这一批里的覆盖和删除写进隔离表。 */
  readonly quarantine: readonly (PartitionRef & {
    readonly raw: unknown;
    readonly reason: string;
  })[];
}

/** 什么都不写的一批（分区那一层）。 */
export const EMPTY_PARTITION_BATCH: PartitionBatch = {
  put: [],
  delete: [],
  deleteGroups: [],
  quarantine: [],
};

/** 存储那一层的一批：分区都填好了；`meta` 是 `undefined` 时不动它。 */
export interface WriteBatch {
  readonly meta: MetaRecord | undefined;
  readonly put: readonly StoredRecord[];
  readonly delete: readonly {
    readonly partition: string;
    readonly collection: string;
    readonly key: string;
  }[];
  readonly deleteGroups: readonly {
    readonly partition: string;
    readonly collection: string;
    readonly group: string;
  }[];
  readonly quarantine: readonly QuarantineRecord[];
}

/** 什么都不写的一批。 */
export const EMPTY_BATCH: WriteBatch = {
  meta: undefined,
  put: [],
  delete: [],
  deleteGroups: [],
  quarantine: [],
};

const KEY_SEPARATOR = '\u0000';

/** 一条记录在「分区 · 类别 · key」下的唯一字串：合并一批、内存版的表都按它认是不是同一条。 */
export function recordKeyOf(ref: {
  readonly partition: string;
  readonly collection: string;
  readonly key: string;
}): string {
  return [ref.partition, ref.collection, ref.key].join(KEY_SEPARATOR);
}

function groupKeyOf(ref: { partition: string; collection: string; group: string }): string {
  return [ref.partition, ref.collection, ref.group].join(KEY_SEPARATOR);
}

/**
 * 把几批改动按先后并成一批：同一条记录后写的算数，删掉再写回来的算写回来，按组删掉的组里先前要写的也不再写。
 * 存储按「隔离、删除、写入」的顺序执行一批，所以并的时候要把被后来的删除盖掉的写入去掉。
 */
export function mergeBatches(batches: readonly WriteBatch[]): WriteBatch {
  return batches.reduce((merged, next) => {
    const putKeys = new Set(next.put.map(recordKeyOf));
    const deletedKeys = new Set(next.delete.map(recordKeyOf));
    const clearedGroups = new Set(next.deleteGroups.map(groupKeyOf));
    const isOverridden = (record: StoredRecord): boolean => {
      const key = recordKeyOf(record);
      const isGroupCleared =
        record.group !== undefined &&
        clearedGroups.has(groupKeyOf({ ...record, group: record.group }));
      return putKeys.has(key) || deletedKeys.has(key) || isGroupCleared;
    };
    return {
      meta: next.meta ?? merged.meta,
      put: [...merged.put.filter((record) => !isOverridden(record)), ...next.put],
      delete: [...merged.delete.filter((ref) => !putKeys.has(recordKeyOf(ref))), ...next.delete],
      deleteGroups: [...merged.deleteGroups, ...next.deleteGroups],
      quarantine: [...merged.quarantine, ...next.quarantine],
    };
  }, EMPTY_BATCH);
}

/** 这一批有没有要写的东西。 */
export function isEmptyBatch(batch: WriteBatch): boolean {
  return (
    batch.meta === undefined &&
    batch.put.length === 0 &&
    batch.delete.length === 0 &&
    batch.deleteGroups.length === 0 &&
    batch.quarantine.length === 0
  );
}

/** 一批里动到的一处：哪个分区、哪一类，写、删的那条的 key，或者按组删的那个组（写的那条记了组也带上）。 */
export interface TouchedRecord {
  readonly partition: string;
  readonly collection: string;
  readonly key?: string | undefined;
  readonly group?: string | undefined;
}

/** 别的页面写了什么：编辑的页面每次写完广播，只读的页面据此让动到的分区重新读。 */
export interface StorageChange {
  readonly touched: readonly TouchedRecord[];
}

/** 一批改动动到了哪些记录。`meta` 只有内核的东西，别的页面不用跟着重新读。 */
export function changeOf(batch: WriteBatch): StorageChange {
  return {
    touched: [
      ...batch.put.map(({ partition, collection, key, group }) => ({
        partition,
        collection,
        key,
        group,
      })),
      ...batch.delete.map(({ partition, collection, key }) => ({ partition, collection, key })),
      ...batch.deleteGroups.map(({ partition, collection, group }) => ({
        partition,
        collection,
        group,
      })),
    ],
  };
}

/** 一个分区读出来的样子：从整个快照里挑出这个分区的，按类别分好。 */
export function partitionOf(snapshot: StoredSnapshot, partition: string): PartitionSnapshot {
  const collections: Record<string, PartitionEntry[]> = {};
  for (const record of snapshot.records) {
    if (record.partition !== partition) {
      continue;
    }
    const entries = collections[record.collection] ?? [];
    entries.push({ key: record.key, group: record.group, value: record.value });
    collections[record.collection] = entries;
  }
  return collections;
}

/** 分区里这一类的记录；没有是空的。 */
export function entriesOf(
  snapshot: PartitionSnapshot,
  collection: string,
): readonly PartitionEntry[] {
  return snapshot[collection] ?? [];
}

/** 分区的一批填上分区名、隔离的时间和程序版本，变成存储那一层的一批。 */
export function stampBatch(
  partition: string,
  batch: PartitionBatch,
  stamp: { readonly now: string; readonly appVersion: string },
): WriteBatch {
  return {
    meta: undefined,
    put: batch.put.map((record) => ({ partition, ...record })),
    delete: batch.delete.map((ref) => ({ partition, ...ref })),
    deleteGroups: batch.deleteGroups.map((ref) => ({ partition, ...ref })),
    quarantine: batch.quarantine.map((record) => ({
      partition,
      ...record,
      at: stamp.now,
      appVersion: stamp.appVersion,
    })),
  };
}

const MIN_EPOCH = 0;

/** `meta` 记录的 schema。 */
const metaRecordSchema = z.object({
  editorEpoch: z.number().int().min(MIN_EPOCH),
  isPersistenceGranted: z.boolean().optional(),
});

/** 写入权编号：`meta` 认不出来时当作 0。 */
export function epochOf(rawMeta: unknown): number {
  const parsed = metaRecordSchema.shape.editorEpoch.safeParse(
    typeof rawMeta === 'object' && rawMeta !== null && 'editorEpoch' in rawMeta
      ? rawMeta.editorEpoch
      : undefined,
  );
  return parsed.success ? parsed.data : MIN_EPOCH;
}

/** 读 `meta` 那一条；认不出来是 `undefined`（当没有，规则 12）。 */
export function parseMeta(rawMeta: unknown): MetaRecord | undefined {
  const parsed = metaRecordSchema.safeParse(rawMeta);
  return parsed.success ? parsed.data : undefined;
}

const refSchema = z.object({ partition: z.string(), collection: z.string(), key: z.string() });

const stashedWritesSchema = z.object({
  epoch: z.number().int().min(MIN_EPOCH),
  batch: z.object({
    meta: metaRecordSchema.optional(),
    put: z.array(refSchema.extend({ group: z.string().optional(), value: z.json() })),
    delete: z.array(refSchema),
    deleteGroups: z.array(
      z.object({ partition: z.string(), collection: z.string(), group: z.string() }),
    ),
    quarantine: z.array(
      refSchema.extend({
        raw: z.unknown(),
        reason: z.string(),
        at: z.string(),
        appVersion: z.string(),
      }),
    ),
  }),
});

/**
 * 读回暂存在页面会话里的改动（存成 JSON 时 `meta` 为空会被丢掉）；认不出来时返回 `undefined`。
 * 各平台的存储实现在 `readStash` 里用它。
 */
export function parseStashedWrites(raw: unknown): { epoch: number; batch: WriteBatch } | undefined {
  const parsed = stashedWritesSchema.safeParse(raw);
  if (!parsed.success) {
    return undefined;
  }
  const { epoch, batch } = parsed.data;
  return { epoch, batch: { ...batch, meta: batch.meta } };
}
