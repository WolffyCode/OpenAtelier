import type { PluginId } from '@openatelier/protocol';
import type { StoreEffect } from './installed-record.ts';
import type { PluginStore } from './plugin-store.ts';

/** 盘上的副作用：删版本目录、版本目录进废纸篓、数据进废纸篓。 */
type DiskEffect = Extract<StoreEffect, { type: 'delete-version' | 'trash-version' | 'trash-data' }>;

/** 剩下归编排做的副作用：起、停插件，取消它的操作（K5、K9）。 */
export type RuntimeEffect = Exclude<StoreEffect, DiskEffect>;

/**
 * 一个插件的数据在哪：配置服务、状态服务各报自己那份（`filesOf`），以后加密钥（K14）。插件仓不自己拼别人地盘上的路径。
 * 报的路径不在也没关系。
 */
export type PluginDataLocator = (id: PluginId) => readonly string[];

/** 做完盘上副作用的结果：没移成、挪进 `trash-pending/` 的有几个；剩下要编排去做的副作用，按原来的顺序。 */
export interface DiskEffectsReport {
  readonly pendingTrash: number;
  readonly runtimeEffects: readonly RuntimeEffect[];
}

function isDiskEffect(effect: StoreEffect): effect is DiskEffect {
  return (
    effect.type === 'delete-version' ||
    effect.type === 'trash-version' ||
    effect.type === 'trash-data'
  );
}

/**
 * 状态机回的副作用里，盘上的那几样只在这里做（需求 0244）：删版本目录（先解除只读）、版本目录和数据进废纸篓（移不进的
 * 挪进 `trash-pending/`，下次启动再试）。按顺序一个个做；起停插件、取消操作原样回给调用方。
 * 移除、卸载都用它；调用方要先把状态机给的新 `installed.json` 写下去再调，中途崩了留下的目录由启动时清孤儿收拾。
 * @throws 删不掉版本目录、挪不进 `trash-pending/` 时（系统错误原样抛）
 */
export async function applyDiskEffects(
  store: Pick<PluginStore, 'deleteVersion' | 'trash' | 'versionDirectory'>,
  effects: readonly StoreEffect[],
  dataLocators: readonly PluginDataLocator[],
): Promise<DiskEffectsReport> {
  let pendingTrash = 0;
  const trash = async (path: string): Promise<void> => {
    const result = await store.trash(path);
    pendingTrash += result.kind === 'pending' ? 1 : 0;
  };
  for (const effect of effects.filter(isDiskEffect)) {
    if (effect.type === 'delete-version') {
      await store.deleteVersion(effect.id, effect.version);
    } else if (effect.type === 'trash-version') {
      await trash(store.versionDirectory(effect.id, effect.version));
    } else {
      for (const path of dataLocators.flatMap((locate) => locate(effect.id))) {
        await trash(path);
      }
    }
  }
  const runtimeEffects = effects.filter((effect): effect is RuntimeEffect => !isDiskEffect(effect));
  return { pendingTrash, runtimeEffects };
}
