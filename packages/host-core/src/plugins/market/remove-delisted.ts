import type { DisplayText, PluginId } from '@openatelier/protocol';
import type { PluginDataLocators } from '../store/disk-effects.ts';
import type { InstalledState } from '../store/installed-record.ts';
import type { PluginStore } from '../store/plugin-store.ts';
import type { PluginCatalog } from './plugin-catalog.ts';

/** 移除了的一个系统插件：给「界面插件」页签顶上的提示用（「<名字> 已不再提供，已移除」，K9）。 */
export interface RemovedPlugin {
  readonly id: PluginId;
  readonly name: DisplayText;
}

/** 启动时移除的结果：移除了哪些，数据没移成、挪进 `trash-pending/` 的有几个。 */
interface RemovalReport {
  readonly removed: readonly RemovedPlugin[];
  readonly pendingTrash: number;
}

const NOTHING_REMOVED: RemovalReport = { removed: [], pendingTrash: 0 };

/** 装着的系统插件里，总清单和安装包里都已经没有的。 */
function delistedSystemPlugins(
  state: InstalledState,
  catalog: Pick<PluginCatalog, 'isListed'>,
  bundledIds: ReadonlySet<string>,
): RemovedPlugin[] {
  return Object.entries(state.plugins)
    .filter(
      ([id, plugin]) => plugin.kind === 'system' && !catalog.isListed(id) && !bundledIds.has(id),
    )
    .map(([id, plugin]) => ({ id, name: plugin.current.name }));
}

/**
 * host 启动、插件起来之前，移除总清单里已经没有的系统插件（设计第 10.10 节、第 10.6 节第 12 条）：`installed.json` 里删掉这一项，
 * 版本目录直接删，数据进废纸篓。一份能用的总清单都没有（第一次启动就离线）、`installed.json` 内容坏了时什么都不动。
 * 仓库插件不进 `installed.json`，不受这条管。这个软件的安装包带着的（`bundledIds`，需求 0268）不移除，按 id，不看来源。
 * @throws 读 `installed.json` 时读盘出错（host 启动时插件仓已经读不出就不调这里，见 `preparePluginStore`）、写不了
 *   `installed.json`、删不掉版本目录时
 */
export async function removeDelistedSystemPlugins(input: {
  readonly store: PluginStore;
  readonly catalog: Pick<PluginCatalog, 'hasUsableIndex' | 'isListed'>;
  /** 这个软件的安装包带着的系统插件 id；没带种子是空的。 */
  readonly bundledIds: ReadonlySet<string>;
  readonly dataLocators: PluginDataLocators;
}): Promise<RemovalReport> {
  const { store, catalog, dataLocators } = input;
  if (!catalog.hasUsableIndex()) {
    return NOTHING_REMOVED;
  }
  const reading = await store.read();
  const removed = delistedSystemPlugins(reading.state, catalog, input.bundledIds);
  if (!reading.isReadable || removed.length === 0) {
    return NOTHING_REMOVED;
  }
  // 插件还没起来，起停、取消用不到
  const { pendingTrash } = await store.apply(
    removed.map(({ id }) => ({ type: 'removed', id })),
    dataLocators,
  );
  return { removed, pendingTrash };
}
