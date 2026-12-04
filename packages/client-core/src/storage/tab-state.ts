import type { CanvasId, ModelDefinition, TabId } from '@openatelier/sdk';
import { tabStateRecordSchema, type QuarantineRecord, type TabStateRecord } from './records.ts';

/** 一个页签打开时，存下来的内容读成了什么样。 */
export type RestoredTabState =
  /** 没存过，或者组件不存内容：从初始状态开始。 */
  | { readonly kind: 'fresh' }
  /** 校验（必要时迁移）过的内容，交给模型的 `create`。 */
  | { readonly kind: 'restored'; readonly persisted: unknown }
  /** 认不出来或者迁移失败：原数据进隔离表，页签回到初始状态，页签上标一个小提示。 */
  | { readonly kind: 'reset'; readonly quarantine: QuarantineRecord }
  /** 内容的版本比组件声明的新：页签显示「打不开」，内容原样留着，不写不删。 */
  | { readonly kind: 'newer' };

/** 读页签内容要用到的、记录以外的东西。 */
export interface RestoreContext {
  readonly tabId: TabId;
  readonly appVersion: string;
  /** 现在的时间，ISO 8601。 */
  readonly now: string;
}

function resetOf(raw: unknown, reason: string, context: RestoreContext): RestoredTabState {
  return {
    kind: 'reset',
    quarantine: {
      store: 'tabStates',
      key: context.tabId,
      raw,
      reason,
      at: context.now,
      appVersion: context.appVersion,
    },
  };
}

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 按组件读一个页签存下来的内容：先核对记录本身，再按组件的 `persisted` 校验；版本比组件声明的旧就调
 * `migrate` 升上来，比它新就按「打不开」处理。出错只影响这一个页签。
 */
export function restoreTabState(
  raw: unknown,
  model: ModelDefinition,
  context: RestoreContext,
): RestoredTabState {
  const { persisted: schema, persistedVersion } = model;
  if (raw === undefined || schema === undefined || persistedVersion === undefined) {
    return { kind: 'fresh' };
  }
  const record = tabStateRecordSchema.safeParse(raw);
  if (!record.success || record.data.component !== model.type) {
    return resetOf(raw, '页签内容的记录认不出来', context);
  }
  const { version } = record.data;
  if (version > persistedVersion) {
    return { kind: 'newer' };
  }
  const migrated = migrateToCurrent(record.data, model);
  if (!migrated.isMigrated) {
    return resetOf(raw, migrated.reason, context);
  }
  const parsed = schema.safeParse(migrated.state);
  if (!parsed.success) {
    return resetOf(raw, `内容不合组件的 persisted：${parsed.error.message}`, context);
  }
  return { kind: 'restored', persisted: parsed.data };
}

type Migrated =
  | { readonly isMigrated: true; readonly state: unknown }
  | { readonly isMigrated: false; readonly reason: string };

// 同版本原样返回；旧版本交给组件的 migrate，没写 migrate 或者它抛错都算迁移失败
function migrateToCurrent(record: TabStateRecord, model: ModelDefinition): Migrated {
  const { version, state } = record;
  if (version === model.persistedVersion) {
    return { isMigrated: true, state };
  }
  if (model.migrate === undefined) {
    return { isMigrated: false, reason: `内容是第 ${version} 版，组件没有写迁移` };
  }
  try {
    return { isMigrated: true, state: model.migrate(state, version) };
  } catch (error) {
    return { isMigrated: false, reason: `从第 ${version} 版迁移失败：${reasonOf(error)}` };
  }
}

/** {@link tabStateRecordOf} 的参数。 */
export interface TabStateSource {
  readonly tabId: TabId;
  readonly canvasId: CanvasId;
  readonly model: ModelDefinition;
  /** 模型 `snapshot()` 的结果。 */
  readonly snapshot: unknown;
}

/**
 * 把模型 `snapshot()` 的结果按组件的 `persisted` 校验后，做成一条页签内容记录。
 * @throws 组件不存内容、结果不合 `persisted`、或者存不成 JSON 时
 */
export function tabStateRecordOf(source: TabStateSource): TabStateRecord {
  const { model } = source;
  if (model.persisted === undefined || model.persistedVersion === undefined) {
    throw new Error(`组件 ${model.type} 不存内容`);
  }
  const persisted: unknown = model.persisted.parse(source.snapshot);
  return tabStateRecordSchema.parse({
    tabId: source.tabId,
    canvasId: source.canvasId,
    component: model.type,
    version: model.persistedVersion,
    state: persisted,
  });
}
