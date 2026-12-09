import type { CanvasId, CardId, JsonValue, TabId } from '@openatelier/sdk';
import { z } from 'zod';
import { canvasIdSchema, tabIdSchema } from '../ids.ts';
import type { Camera } from '../layout/world.ts';
import {
  cameraSchema,
  cardStateSchema,
  groupCardsSchema,
  type CardState,
} from '../models/canvas-state.ts';

/**
 * 工作台的 IndexedDB 数据库名。每个页面来源（Mac 客户端是应用自己的数据目录）一份。
 * 卡片改成世界坐标时（需求 0186）换了名字：软件还没发过版，旧库里格子坐标的布局不读、不迁，第一次打开新库跟全新安装一样。
 */
export const WORKBENCH_DATABASE = 'openatelier-canvas';

/** 四张表的名字。 */
export const STORE_NAMES = {
  meta: 'meta',
  canvases: 'canvases',
  tabStates: 'tabStates',
  quarantine: 'quarantine',
} as const;

/** `meta` 表里那唯一一条记录的 key。 */
export const META_KEY = 'main';

/** `tabStates` 表上按画布查的索引名：删画布时按它把页签内容一起删掉。 */
export const TAB_STATES_BY_CANVAS = 'canvasId';

/**
 * `meta` 表的那一条：画布列表的顺序、当前是哪张画布、写入权编号。
 * 一张画布都没有时 `activeCanvasId` 是 `null`（需求 0009）。
 */
export interface MetaRecord {
  readonly activeCanvasId: CanvasId | null;
  readonly canvasOrder: readonly CanvasId[];
  /** 写入权编号：拿到编辑权的页面把它加一并记下自己的，之后每次写都先核对。 */
  readonly editorEpoch: number;
  /** 首次打开时申请长期保存（`navigator.storage.persist()`）的结果；还没申请过时没有这一项。 */
  readonly isPersistenceGranted?: boolean | undefined;
}

/**
 * `canvases` 表的一条：一张画布的名字、图标、镜头和卡片。名字和图标归画布记录自己，
 * `meta` 坏了也能完整重建画布列表。卡片和页签的结构就是画布模型的状态（{@link CardState}），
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

/** 隔离表的来源表。 */
export type QuarantineSource = 'meta' | 'canvases' | 'tabStates';

/** `quarantine` 表的一条：要覆盖或删掉的数据，先原样拷进来。这张表只进不出。 */
export interface QuarantineRecord {
  readonly store: QuarantineSource;
  readonly key: string;
  readonly raw: unknown;
  /** 为什么进来：读不出来、迁移失败、清扫…… */
  readonly reason: string;
  /** ISO 8601 时间。 */
  readonly at: string;
  /** 当时的程序版本。 */
  readonly appVersion: string;
}

const MIN_EPOCH = 0;
const MIN_PERSISTED_VERSION = 1;

/** `meta` 记录的 schema。 */
export const metaRecordSchema = z.object({
  activeCanvasId: canvasIdSchema.nullable(),
  canvasOrder: z.array(canvasIdSchema),
  editorEpoch: z.number().int().min(MIN_EPOCH),
  isPersistenceGranted: z.boolean().optional(),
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

/** 跨表一致的一次读：三张表此刻的原始内容。`meta` 没有那一条时是 `undefined`。 */
export interface StoredSnapshot {
  readonly meta: unknown;
  readonly canvases: readonly StoredEntry[];
  readonly tabStates: readonly StoredEntry[];
}

/** 一条完整画布记录的 schema（卡片也按画布模型的 schema 校验）。 */
const canvasRecordSchema = canvasEnvelopeSchema.extend({
  cards: z.array(cardStateSchema),
  groupCards: groupCardsSchema,
});

/** 一批在同一个事务里写进去的改动。 */
export interface WriteBatch {
  /** 整条换掉 `meta`；`undefined` 是不动它。 */
  readonly meta: MetaRecord | undefined;
  readonly putCanvases: readonly CanvasRecord[];
  readonly deleteCanvases: readonly string[];
  readonly putTabStates: readonly TabStateRecord[];
  readonly deleteTabStates: readonly string[];
  /** 按 `canvasId` 索引删掉这些画布的所有页签内容。 */
  readonly deleteTabStatesOfCanvases: readonly string[];
  /** 先于这一批里的覆盖和删除写进隔离表。 */
  readonly quarantine: readonly QuarantineRecord[];
}

/** 什么都不写的一批。 */
export const EMPTY_BATCH: WriteBatch = {
  meta: undefined,
  putCanvases: [],
  deleteCanvases: [],
  putTabStates: [],
  deleteTabStates: [],
  deleteTabStatesOfCanvases: [],
  quarantine: [],
};

/**
 * 把几批改动按先后并成一批：同一条记录后写的算数，删掉再写回来的算写回来，画布删掉了它先前要写的
 * 页签内容也不再写。存储按「隔离、删除、写入」的顺序执行一批，所以并的时候要把被后来的删除盖掉的写入去掉。
 */
export function mergeBatches(batches: readonly WriteBatch[]): WriteBatch {
  return batches.reduce((merged, next) => {
    const putCanvasIds = new Set<string>(next.putCanvases.map((canvas) => canvas.id));
    const putTabIds = new Set<string>(next.putTabStates.map((record) => record.tabId));
    const deletedCanvasIds = new Set(next.deleteCanvases);
    const deletedTabIds = new Set(next.deleteTabStates);
    const clearedCanvasIds = new Set(next.deleteTabStatesOfCanvases);
    const isTabStateOverridden = (record: TabStateRecord): boolean =>
      putTabIds.has(record.tabId) ||
      deletedTabIds.has(record.tabId) ||
      clearedCanvasIds.has(record.canvasId);
    return {
      meta: next.meta ?? merged.meta,
      putCanvases: [
        ...merged.putCanvases.filter(
          (canvas) => !putCanvasIds.has(canvas.id) && !deletedCanvasIds.has(canvas.id),
        ),
        ...next.putCanvases,
      ],
      deleteCanvases: [
        ...merged.deleteCanvases.filter((id) => !putCanvasIds.has(id)),
        ...next.deleteCanvases,
      ],
      putTabStates: [
        ...merged.putTabStates.filter((record) => !isTabStateOverridden(record)),
        ...next.putTabStates,
      ],
      deleteTabStates: [
        ...merged.deleteTabStates.filter((id) => !putTabIds.has(id)),
        ...next.deleteTabStates,
      ],
      deleteTabStatesOfCanvases: [
        ...merged.deleteTabStatesOfCanvases,
        ...next.deleteTabStatesOfCanvases,
      ],
      quarantine: [...merged.quarantine, ...next.quarantine],
    };
  }, EMPTY_BATCH);
}

/** 这一批有没有要写的东西。 */
export function isEmptyBatch(batch: WriteBatch): boolean {
  return (
    batch.meta === undefined &&
    batch.putCanvases.length === 0 &&
    batch.deleteCanvases.length === 0 &&
    batch.putTabStates.length === 0 &&
    batch.deleteTabStates.length === 0 &&
    batch.deleteTabStatesOfCanvases.length === 0 &&
    batch.quarantine.length === 0
  );
}

/** 别的页面写了什么：编辑的页面每次写完广播，只读的页面据此重新读。 */
export interface StorageChange {
  /** 记录或页签内容变了的画布。 */
  readonly canvasIds: readonly string[];
  readonly isMetaChanged: boolean;
}

/** 一批改动动到了哪些画布、动没动 `meta`。 */
export function changeOf(batch: WriteBatch): StorageChange {
  const canvasIds = new Set([
    ...batch.putCanvases.map((canvas) => canvas.id),
    ...batch.deleteCanvases,
    ...batch.putTabStates.map((record) => record.canvasId),
    ...batch.deleteTabStatesOfCanvases,
  ]);
  return { canvasIds: [...canvasIds], isMetaChanged: batch.meta !== undefined };
}

const quarantineRecordSchema = z.object({
  store: z.enum(['meta', 'canvases', 'tabStates']),
  key: z.string(),
  raw: z.unknown(),
  reason: z.string(),
  at: z.string(),
  appVersion: z.string(),
});

const stashedWritesSchema = z.object({
  epoch: z.number().int().min(MIN_EPOCH),
  batch: z.object({
    meta: metaRecordSchema.optional(),
    putCanvases: z.array(canvasRecordSchema),
    deleteCanvases: z.array(z.string()),
    putTabStates: z.array(tabStateRecordSchema),
    deleteTabStates: z.array(z.string()),
    deleteTabStatesOfCanvases: z.array(z.string()),
    quarantine: z.array(quarantineRecordSchema),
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
  return { epoch, batch: { ...EMPTY_BATCH, ...batch, meta: batch.meta } };
}
