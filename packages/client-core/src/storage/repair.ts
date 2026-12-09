import type { CanvasId, TabId } from '@openatelier/sdk';
import { createCanvasId, createTabId, isCanvasId } from '../ids.ts';
import type { CanvasSummary } from '../models/canvas-list-model.ts';
import type { CardState } from '../models/canvas-state.ts';
import {
  EMPTY_CANVAS_LAYOUT,
  parseCanvasRecord,
  salvageCanvasLabel,
  type CanvasLayout,
  type ParsedCanvas,
} from './repair-canvas.ts';
import {
  EMPTY_BATCH,
  metaRecordSchema,
  tabStateRecordSchema,
  type CanvasRecord,
  type MetaRecord,
  type QuarantineRecord,
  type QuarantineSource,
  type StoredEntry,
  type StoredSnapshot,
  type TabStateRecord,
  type WriteBatch,
} from './records.ts';

/** 修复时要用到的、存储以外的东西。 */
export interface RepairContext {
  readonly appVersion: string;
  /** 现在的时间，ISO 8601；记进隔离表。 */
  readonly now: string;
  /** 首次打开（存储里什么都没有）时预置的那张画布的名字和图标。 */
  readonly firstCanvas: { readonly name: string; readonly icon: string };
  /** 读不出来的画布，名字和图标也认不出来时，画布列表里用的名字和图标。 */
  readonly unreadableCanvas: { readonly name: string; readonly icon: string };
}

/** 读出来、修好的整个工作台。 */
export interface RepairedWorkbench {
  /** 画布列表：按顺序的画布，和当前是哪张。 */
  readonly canvases: readonly CanvasSummary[];
  readonly activeCanvasId: CanvasId | null;
  readonly layouts: ReadonlyMap<CanvasId, CanvasLayout>;
  /** 页签内容的原始记录，按（修过的）页签 id；还没按组件校验。 */
  readonly tabStates: ReadonlyMap<string, unknown>;
  /** 整条记录读不出来、显示为空白的画布。 */
  readonly unreadableCanvasIds: ReadonlySet<CanvasId>;
  /** 申请长期保存的结果；还没申请过（首次打开）是 `undefined`。 */
  readonly isPersistenceGranted: boolean | undefined;
  /** 所有记录都原样通过了校验，什么都没修：启动清扫的条件之一。 */
  readonly isClean: boolean;
  /** 编辑的页面要写回去的修复：先把要覆盖、删掉的原样放进隔离表。`meta` 的写入权编号由写的人填。 */
  readonly repairs: WriteBatch;
  /** 修了什么，记进日志。 */
  readonly problems: readonly string[];
}

/** 写入权编号：`meta` 认不出来时当作 0。 */
export function epochOf(rawMeta: unknown): number {
  const parsed = metaRecordSchema.shape.editorEpoch.safeParse(
    typeof rawMeta === 'object' && rawMeta !== null && 'editorEpoch' in rawMeta
      ? rawMeta.editorEpoch
      : undefined,
  );
  return parsed.success ? parsed.data : 0;
}

interface Collected {
  readonly canvases: Map<CanvasId, ParsedCanvas>;
  readonly unreadableCanvasIds: Set<CanvasId>;
  readonly quarantine: QuarantineRecord[];
  readonly putCanvases: CanvasRecord[];
  readonly deleteCanvases: string[];
  readonly problems: string[];
}

function quarantineOf(
  entry: { readonly store: QuarantineSource; readonly key: string; readonly raw: unknown },
  reason: string,
  context: RepairContext,
): QuarantineRecord {
  return { ...entry, reason, at: context.now, appVersion: context.appVersion };
}

function recordOf(canvas: ParsedCanvas): CanvasRecord {
  return { id: canvas.id, name: canvas.name, icon: canvas.icon, ...canvas.layout };
}

/**
 * 逐条读画布记录：读不出来的原样进隔离表、换成一张空白画布；key 都不像画布 id 的进隔离表后删掉；
 * 修过的原样进隔离表、写回修好的。
 */
function collectCanvases(entries: readonly StoredEntry[], context: RepairContext): Collected {
  const collected: Collected = {
    canvases: new Map(),
    unreadableCanvasIds: new Set(),
    quarantine: [],
    putCanvases: [],
    deleteCanvases: [],
    problems: [],
  };
  for (const entry of entries) {
    const raw = { store: 'canvases', key: entry.key, raw: entry.value } as const;
    const parsed = parseCanvasRecord(entry.value);
    if (parsed === undefined || parsed.id !== entry.key) {
      collectUnreadable(collected, raw, context);
      continue;
    }
    if (parsed.problems.length > 0) {
      collected.quarantine.push(quarantineOf(raw, parsed.problems.join('；'), context));
      collected.putCanvases.push(recordOf(parsed));
      collected.problems.push(...parsed.problems.map((problem) => `画布 ${parsed.id}：${problem}`));
    }
    collected.canvases.set(parsed.id, parsed);
  }
  return collected;
}

function collectUnreadable(
  collected: Collected,
  raw: { readonly store: 'canvases'; readonly key: string; readonly raw: unknown },
  context: RepairContext,
): void {
  collected.quarantine.push(quarantineOf(raw, '画布记录读不出来', context));
  if (!isCanvasId(raw.key)) {
    collected.deleteCanvases.push(raw.key);
    collected.problems.push(`画布记录 ${raw.key} 读不出来，key 也不是画布 id，进了隔离表`);
    return;
  }
  const blank: ParsedCanvas = {
    id: raw.key,
    ...salvageCanvasLabel(raw.raw, context.unreadableCanvas),
    layout: EMPTY_CANVAS_LAYOUT,
    problems: [],
  };
  collected.canvases.set(blank.id, blank);
  collected.unreadableCanvasIds.add(blank.id);
  // 不把空白记录写回去：坏记录留在存储里，每次启动都认得出它读不出来、都显示提示，启动清扫也永远不会跑
  // （有修复就不清），它那些页签的内容就一直不删（需求 0004「它的页签内容不删」）
  collected.problems.push(`画布 ${raw.key} 的记录读不出来，进了隔离表，先显示为空白`);
}

interface OrderedMeta {
  readonly order: CanvasId[];
  readonly activeCanvasId: CanvasId | null;
}

/** 画布列表的顺序：`meta` 里列着、确实有记录的按原顺序，没列着的按 id 排在后面；当前画布不在就取第一张。 */
function orderCanvases(meta: MetaRecord | undefined, canvasIds: readonly CanvasId[]): OrderedMeta {
  const existing = new Set(canvasIds);
  const listed = [...new Set(meta?.canvasOrder ?? [])].filter((id) => existing.has(id));
  const listedSet = new Set(listed);
  const unlisted = canvasIds.filter((id) => !listedSet.has(id)).toSorted();
  const order = [...listed, ...unlisted];
  const active = meta?.activeCanvasId;
  const activeCanvasId =
    active !== null && active !== undefined && existing.has(active) ? active : null;
  return { order, activeCanvasId: activeCanvasId ?? order[0] ?? null };
}

function isSameOrder(meta: MetaRecord, ordered: OrderedMeta): boolean {
  const isSameLength = meta.canvasOrder.length === ordered.order.length;
  const isSameIds = meta.canvasOrder.every((id, index) => ordered.order[index] === id);
  return isSameLength && isSameIds && meta.activeCanvasId === ordered.activeCanvasId;
}

interface RepairedMeta {
  readonly ordered: OrderedMeta;
  readonly isPersistenceGranted: boolean | undefined;
  readonly put: MetaRecord | undefined;
  readonly quarantine: readonly QuarantineRecord[];
  readonly problems: readonly string[];
}

/** 读 `meta`：读不出来的原样进隔离表，从画布记录重建；跟现有的画布对不上的改到对得上。 */
function repairMeta(
  rawMeta: unknown,
  canvasIds: readonly CanvasId[],
  context: RepairContext,
): RepairedMeta {
  const parsed = rawMeta === undefined ? undefined : metaRecordSchema.safeParse(rawMeta);
  const meta = parsed?.success === true ? parsed.data : undefined;
  const ordered = orderCanvases(meta, canvasIds);
  const isPersistenceGranted = meta?.isPersistenceGranted;
  const put: MetaRecord = {
    canvasOrder: ordered.order,
    activeCanvasId: ordered.activeCanvasId,
    editorEpoch: epochOf(rawMeta),
    isPersistenceGranted,
  };
  if (parsed !== undefined && !parsed.success) {
    const raw = { store: 'meta', key: 'main', raw: rawMeta } as const;
    return {
      ordered,
      isPersistenceGranted,
      put,
      quarantine: [quarantineOf(raw, '画布列表的记录读不出来', context)],
      problems: ['画布列表的记录读不出来，进了隔离表，按画布记录重建'],
    };
  }
  if (meta !== undefined && isSameOrder(meta, ordered)) {
    return { ordered, isPersistenceGranted, put: undefined, quarantine: [], problems: [] };
  }
  const problems = meta === undefined ? [] : ['画布列表的记录跟现有的画布对不上，改到对得上'];
  return { ordered, isPersistenceGranted, put, quarantine: [], problems };
}

interface DedupedTabs {
  readonly layouts: Map<CanvasId, CanvasLayout>;
  readonly tabStates: Map<string, unknown>;
  readonly putTabStates: TabStateRecord[];
  readonly changedCanvasIds: Set<CanvasId>;
  readonly problems: string[];
}

/**
 * 页签 id 在整个工作台里唯一：同一张画布或不同画布之间重复的，后出现的换新 id，它的内容拷一份给新 id。
 * 画布按画布列表的顺序看，先看到的算先出现。
 */
function dedupeTabIds(
  order: readonly CanvasId[],
  canvases: ReadonlyMap<CanvasId, ParsedCanvas>,
  rawTabStates: ReadonlyMap<string, unknown>,
): DedupedTabs {
  const deduped: DedupedTabs = {
    layouts: new Map(),
    tabStates: new Map(rawTabStates),
    putTabStates: [],
    changedCanvasIds: new Set(),
    problems: [],
  };
  const seen = new Set<string>();
  for (const canvasId of order) {
    const canvas = canvases.get(canvasId);
    if (canvas !== undefined) {
      deduped.layouts.set(canvasId, dedupeCanvasTabs(canvas, seen, deduped));
    }
  }
  return deduped;
}

function dedupeCanvasTabs(
  canvas: ParsedCanvas,
  seen: Set<string>,
  deduped: DedupedTabs,
): CanvasLayout {
  const cards = canvas.layout.cards.map((card): CardState => {
    const renamed = new Map<string, TabId>();
    const tabs = card.tabs.map((tab) => {
      if (!seen.has(tab.id)) {
        seen.add(tab.id);
        return tab;
      }
      const newId = createTabId();
      seen.add(newId);
      renamed.set(tab.id, newId);
      copyTabState({ from: tab.id, to: newId, canvasId: canvas.id }, deduped);
      deduped.changedCanvasIds.add(canvas.id);
      deduped.problems.push(`画布 ${canvas.id}：页签 id ${tab.id} 重复了，后一个换成了 ${newId}`);
      return { ...tab, id: newId };
    });
    // 当前页签被换了 id、而且这张卡里没有别的页签还用着旧 id，就跟着换
    const isActiveStillHere = tabs.some((tab) => tab.id === card.activeTabId);
    const activeTabId = isActiveStillHere
      ? card.activeTabId
      : (renamed.get(card.activeTabId) ?? card.activeTabId);
    return { ...card, tabs, activeTabId };
  });
  return { ...canvas.layout, cards };
}

function copyTabState(
  copy: { readonly from: string; readonly to: TabId; readonly canvasId: CanvasId },
  deduped: DedupedTabs,
): void {
  const raw = deduped.tabStates.get(copy.from);
  const parsed = tabStateRecordSchema.safeParse(raw);
  if (!parsed.success) {
    return;
  }
  const record: TabStateRecord = { ...parsed.data, tabId: copy.to, canvasId: copy.canvasId };
  deduped.tabStates.set(copy.to, record);
  deduped.putTabStates.push(record);
}

function firstOpen(context: RepairContext): RepairedWorkbench {
  const id = createCanvasId();
  const canvas = { id, ...context.firstCanvas };
  const layout = EMPTY_CANVAS_LAYOUT;
  return {
    canvases: [canvas],
    activeCanvasId: id,
    layouts: new Map([[id, layout]]),
    tabStates: new Map(),
    unreadableCanvasIds: new Set(),
    isPersistenceGranted: undefined,
    isClean: true,
    repairs: {
      ...EMPTY_BATCH,
      meta: { activeCanvasId: id, canvasOrder: [id], editorEpoch: 0 },
      putCanvases: [{ ...canvas, ...layout }],
    },
    problems: [],
  };
}

/**
 * 把存储里读出来的原始记录变成能用的工作台：能修的修好，修不了的原样进隔离表再重置，绝不悄悄删掉。
 * 存储里什么都没有时是首次打开：预置一张空画布。页签内容在这里只按页签 id 对好，内容本身等组件登记了、
 * 页签打开时再按组件校验和迁移。纯函数：不写存储，要写回去的都在 `repairs` 里。
 */
export function repairWorkbench(
  snapshot: StoredSnapshot,
  context: RepairContext,
): RepairedWorkbench {
  if (snapshot.meta === undefined && snapshot.canvases.length === 0) {
    return firstOpen(context);
  }
  const collected = collectCanvases(snapshot.canvases, context);
  const meta = repairMeta(snapshot.meta, [...collected.canvases.keys()], context);
  const rawTabStates = new Map(snapshot.tabStates.map((entry) => [entry.key, entry.value]));
  const deduped = dedupeTabIds(meta.ordered.order, collected.canvases, rawTabStates);
  const putCanvases = collected.putCanvases.filter(
    (record) => !deduped.changedCanvasIds.has(record.id),
  );
  const canvases = meta.ordered.order.flatMap((id) => {
    const canvas = collected.canvases.get(id);
    return canvas === undefined ? [] : [{ id, name: canvas.name, icon: canvas.icon }];
  });
  const dedupedRecords = canvases.flatMap((summary) => {
    const layout = deduped.layouts.get(summary.id);
    return deduped.changedCanvasIds.has(summary.id) && layout !== undefined
      ? [{ ...summary, ...layout }]
      : [];
  });
  const problems = [...collected.problems, ...meta.problems, ...deduped.problems];
  const quarantinedKeys = new Set(collected.quarantine.map((record) => record.key));
  const dedupeQuarantine = dedupedQuarantine(snapshot, deduped, context).filter(
    (record) => !quarantinedKeys.has(record.key),
  );
  return {
    canvases,
    activeCanvasId: meta.ordered.activeCanvasId,
    layouts: deduped.layouts,
    tabStates: deduped.tabStates,
    unreadableCanvasIds: collected.unreadableCanvasIds,
    isPersistenceGranted: meta.isPersistenceGranted,
    isClean: problems.length === 0,
    repairs: {
      ...EMPTY_BATCH,
      meta: meta.put,
      putCanvases: [...putCanvases, ...dedupedRecords],
      deleteCanvases: collected.deleteCanvases,
      putTabStates: deduped.putTabStates,
      quarantine: [...collected.quarantine, ...meta.quarantine, ...dedupeQuarantine],
    },
    problems,
  };
}

// 页签 id 去重会改写画布记录：没进过隔离表的，原样先放一份进去
function dedupedQuarantine(
  snapshot: StoredSnapshot,
  deduped: DedupedTabs,
  context: RepairContext,
): QuarantineRecord[] {
  return snapshot.canvases.flatMap((entry) => {
    const isChanged = isCanvasId(entry.key) && deduped.changedCanvasIds.has(entry.key);
    return isChanged
      ? [
          quarantineOf(
            { store: 'canvases', key: entry.key, raw: entry.value },
            '页签 id 重复',
            context,
          ),
        ]
      : [];
  });
}
