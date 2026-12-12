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
import type { BundledSeeds } from './seeds/bundled-seeds.ts';
import { seedPluginStore, type AppliedSeed } from './seeds/seed-store.ts';

/** 整理插件仓要的东西。 */
export interface PluginStoreStartup {
  readonly store: PluginStore;
  /** 安装包带的插件包（需求 0268）；开发版、测试 host、ad-hoc 包没有。 */
  readonly seeds: BundledSeeds | undefined;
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
  /** 插件仓整理好了（内容读不出的记录已经移走、从空的重来）；读盘出错时是 false，这次不登记插件仓里的插件。 */
  readonly isReadable: boolean;
  /** 这次启动时 `installed.json` 内容读不出，移走了、从空的重来（出提示，需求 0278）。 */
  readonly isReset: boolean;
  /** 下插件包（装、更新用）。 */
  readonly downloads: PluginDownloads;
  /** 这次启动移除了的系统插件（提示用）。 */
  readonly removed: readonly RemovedPlugin[];
  /** 这次启动换上了软件自带的那一版的系统插件（提示用，需求 0268）。 */
  readonly applied: readonly AppliedSeed[];
}

// 第 8 条只回两种起停：系统插件换回的那一版要起（start），自定义插件停用（stop）
function logCrashedTrial(logger: Pick<Logger, 'warn'>, effect: RuntimeEffect): void {
  if (effect.type === 'start') {
    logger.warn('插件 %s 上次崩在试用中，换回了 %s', effect.id, effect.version);
  } else if (effect.type === 'stop') {
    logger.warn('插件 %s 上次崩在试用中，停用了', effect.id);
  }
}

// 安装包带着的系统插件 id：种子清单核不过就是空的（一个都不装，也就不护着）
async function bundledIdsOf(seeds: BundledSeeds | undefined): Promise<ReadonlySet<string>> {
  const reading = await seeds?.read();
  return new Set(reading?.ok === true ? reading.seeds.plugins.map(({ id }) => id) : []);
}

/**
 * 插件仓整理好了（读盘没出错）才做的那几步，按顺序：按安装包的种子装、换（需求 0268，业务机制第 6.4 节）→ 移除总清单和安装包里
 * 都已经没有的系统插件 → 上次留下的「试用中」判起不来（需求 0250，设计第 10.6 节第 8 条：系统插件退回去、别的停用；插件都还
 * 没起，起停交给之后的读候选）。退到自带的要用种子记下的那一版，所以种子在前。
 */
async function tidyReadableStore(
  startup: PluginStoreStartup,
  catalog: PluginCatalog,
): Promise<Pick<PreparedPluginStore, 'removed' | 'applied'>> {
  const { store, logger, dataLocators } = startup;
  const seeding =
    startup.seeds === undefined
      ? { applied: [] }
      : await seedPluginStore({
          store,
          seeds: startup.seeds,
          pluginApi: PLUGIN_API_LEVELS,
          dataLocators,
          logger,
        });
  const { removed } = await removeDelistedSystemPlugins({
    store,
    catalog,
    bundledIds: await bundledIdsOf(startup.seeds),
    dataLocators,
  });
  for (const plugin of removed) {
    logger.info('系统插件 %s 已经从总清单里撤下，移除了', plugin.id);
  }
  const at = new Date(startup.timers.now()).toISOString();
  const { runtimeEffects } = await store.apply([{ type: 'host-starting', at }], dataLocators);
  runtimeEffects.forEach((effect) => logCrashedTrial(logger, effect));
  return { removed, applied: seeding.applied };
}

/**
 * host 起插件之前整理插件仓（需求 0244 定的顺序，0242 接进 host 启动）：记录读不出就移走、从空的重来（需求 0278）→ 清孤儿和
 * 没进成废纸篓的 → 检索读共用检查的总清单 → 整理好了才做 {@link tidyReadableStore} 那几步 → 清 `staging/`、删不是最新一版的下载。
 * 读不了 `installed.json`（读盘出错，没权限、IO 出错这类）、读不出的记录连 `trash-pending/` 也挪不进，都不让 host 起不来：记一条警告，这次不清孤儿、不装种子、不移除系统插件、
 * 不登记插件仓里的插件（之后每一步还要读它，照样会出错），只有仓库插件；下次启动再读。
 * @throws 写不了 `installed.json`、删不掉版本目录、清不了 `staging/` 时
 */
export async function preparePluginStore(
  startup: PluginStoreStartup,
): Promise<PreparedPluginStore> {
  const { store, logger } = startup;
  let isReadable = true;
  let isReset = false;
  try {
    const report = await store.startUp();
    isReset = report.isReset;
    if (report.isReset) {
      logger.warn('插件仓的记录读不出，移进了废纸篓，装过的版本也一起移走，从空的重来');
    }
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
  const tidied = isReadable
    ? await tidyReadableStore(startup, catalog)
    : { removed: [], applied: [] };
  const downloads = new PluginDownloads({
    store,
    baseUrl: startup.downloads.baseUrl,
    agent: releaseAgentOf(startup.downloads.proxy),
  });
  await downloads.sweep([...catalog.entries().values()]);
  return { catalog, isReadable, isReset, downloads, ...tidied };
}
