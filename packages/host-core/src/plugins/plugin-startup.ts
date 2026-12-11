import { PLUGIN_API_LEVELS, type AppInfo } from '@openatelier/sdk';
import type { Logger } from 'cordis';
import type { HostTimers } from '../timers.ts';
import { HOST_PLATFORM, releaseAgentOf } from '../updates/release-http.ts';
import type { ReleaseIndexFeed } from '../updates/release-index-feed.ts';
import { PluginCatalog } from './market/plugin-catalog.ts';
import { PluginDownloads } from './market/plugin-downloads.ts';
import { removeDelistedSystemPlugins, type RemovedPlugin } from './market/remove-delisted.ts';
import type { PluginDataLocators, RuntimeEffect } from './store/disk-effects.ts';
import type { PluginStore } from './store/plugin-store.ts';

/** 整理插件仓要的东西。 */
export interface PluginStoreStartup {
  readonly store: PluginStore;
  /** 共用检查（已经起好）；开发版、alpha 没有，检索结果就是空的，什么都不移除。 */
  readonly feed: ReleaseIndexFeed | undefined;
  readonly app: Pick<AppInfo, 'version' | 'channel'>;
  /** 下插件包的地方：主进程交来的 GitHub 根地址和代理；没有（开发版、测试 host）就用正式的根地址、直连。 */
  readonly downloads: { readonly baseUrl: string; readonly proxy: string | undefined };
  /** 插件的数据在哪：配置服务、状态服务各一份（移除系统插件时数据进废纸篓）。 */
  readonly dataLocators: PluginDataLocators;
  readonly logger: Pick<Logger, 'info' | 'warn'>;
  readonly timers: Pick<HostTimers, 'now'>;
}

/** 整理完的插件仓。 */
export interface PreparedPluginStore {
  /** 检索：之后跟着共用检查变，K9 拼插件列表要用。 */
  readonly catalog: PluginCatalog;
  /** `installed.json` 读得出（内容坏了也算读得出，当什么都没装）；读盘出错时是 false，这次不登记插件仓里的插件。 */
  readonly isReadable: boolean;
  /** 下插件包（装、更新用）。 */
  readonly downloads: PluginDownloads;
  /** 这次启动移除了的系统插件（提示用）。 */
  readonly removed: readonly RemovedPlugin[];
}

// 第 8 条只回两种起停：系统插件换回的那一版要起（start），自定义插件停用（stop）
function logCrashedTrial(logger: Pick<Logger, 'warn'>, effect: RuntimeEffect): void {
  if (effect.type === 'start') {
    logger.warn('插件 %s 上次崩在试用中，换回了 %s', effect.id, effect.version);
  } else if (effect.type === 'stop') {
    logger.warn('插件 %s 上次崩在试用中，停用了', effect.id);
  }
}

/**
 * host 起插件之前整理插件仓（需求 0244 定的顺序，0242 接进 host 启动）：清孤儿和没进成废纸篓的 → 检索读共用检查的总清单 →
 * 移除总清单里已经没有的系统插件 → 上次留下的「试用中」判起不来（需求 0250，设计第 10.6 节第 8 条：系统插件换回上一版、
 * 别的停用；插件都还没起，起停交给之后的读候选）→ 清 `staging/`、删不是最新一版的下载。
 * 读不了 `installed.json`（读盘出错，没权限、IO 出错这类）不让 host 起不来：记一条警告，这次不清孤儿、不移除系统插件、
 * 不登记插件仓里的插件（之后每一步还要读它，照样会出错），只有仓库插件；下次启动再读。
 * @throws 写不了 `installed.json`、删不掉版本目录、清不了 `staging/` 时
 */
export async function preparePluginStore(
  startup: PluginStoreStartup,
): Promise<PreparedPluginStore> {
  const { store, logger } = startup;
  let isReadable = true;
  try {
    const report = await store.startUp();
    if (report.orphansLeft > 0 || report.pendingTrash > 0) {
      logger.warn(
        '插件仓里还有 %d 个孤儿、%d 个没进废纸篓的',
        report.orphansLeft,
        report.pendingTrash,
      );
    }
  } catch (error) {
    isReadable = false;
    logger.warn('整理插件仓出错，这次不登记插件仓里的插件：%s', String(error));
  }
  const catalog = new PluginCatalog({
    feed: startup.feed,
    channel: startup.app.channel,
    host: {
      appVersion: startup.app.version,
      pluginApi: PLUGIN_API_LEVELS,
      platform: HOST_PLATFORM,
    },
    logger,
  });
  catalog.start();
  const removedPlugins: RemovedPlugin[] = [];
  if (isReadable) {
    const { removed } = await removeDelistedSystemPlugins({
      store,
      catalog,
      dataLocators: startup.dataLocators,
    });
    for (const plugin of removed) {
      logger.info('系统插件 %s 已经从总清单里撤下，移除了', plugin.id);
      removedPlugins.push(plugin);
    }
    const at = new Date(startup.timers.now()).toISOString();
    const { runtimeEffects } = await store.apply(
      [{ type: 'host-starting', at }],
      startup.dataLocators,
    );
    runtimeEffects.forEach((effect) => logCrashedTrial(logger, effect));
  }
  const downloads = new PluginDownloads({
    store,
    baseUrl: startup.downloads.baseUrl,
    agent: releaseAgentOf(startup.downloads.proxy),
  });
  await downloads.sweep([...catalog.entries().values()]);
  return { catalog, isReadable, downloads, removed: removedPlugins };
}
