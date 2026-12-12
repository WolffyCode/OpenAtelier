import type { DisplayText, HostId, PluginList } from '@openatelier/protocol';
import type { Logger } from 'cordis';
import type { HostTimers } from '../../timers.ts';
import type { PluginService, PluginServiceStore } from '../plugin-service.ts';
import { OperationQueue } from './operation-queue.ts';
import { PendingCards } from './pending-cards.ts';
import type { PluginCatalog } from './plugin-catalog.ts';
import type { PluginDownloads } from './plugin-downloads.ts';
import { PluginListSource } from './plugin-list.ts';
import { NOTICE_CODES, PluginNotices } from './plugin-notices.ts';
import { PluginOperations, type PluginOperationsParts } from './plugin-operations.ts';

/** 「界面插件」页签那一摊（需求 0254）：会改东西的操作、插件列表、等确认的卡、操作队列。 */
export interface PluginMarket {
  readonly operations: PluginOperations;
  readonly list: PluginListSource;
  readonly cards: PendingCards;
  /** 软件换包前关上、打开（K19 经 `host.sock` 接）。 */
  readonly queue: OperationQueue;
}

/** 搭这一摊要的东西。 */
export interface PluginMarketParts {
  readonly hostId: HostId;
  readonly app: PluginList['app'];
  readonly store: PluginServiceStore;
  readonly plugins: PluginService;
  readonly catalog: PluginCatalog;
  readonly downloads: PluginDownloads;
  readonly feed: PluginOperationsParts['feed'];
  /** 这次启动时移除了的系统插件（出「已不再提供，已移除」的提示）。 */
  readonly removed: readonly { readonly id: string; readonly name: DisplayText }[];
  readonly timers: Pick<HostTimers, 'now' | 'schedule'>;
  readonly logger: Pick<Logger, 'warn' | 'info'>;
}

function zhOf(name: DisplayText): string {
  return typeof name === 'string' ? name : name['zh-CN'];
}

/** 把这一摊搭起来：插件仓这次读得出才有（读不出时装、更新这些都做不了）。 */
export function createPluginMarket(parts: PluginMarketParts): PluginMarket {
  const { plugins, timers } = parts;
  const queue = new OperationQueue(timers);
  const cards = new PendingCards();
  const notices = new PluginNotices(() => timers.now());
  for (const { id, name } of parts.removed) {
    notices.add({
      pluginId: id,
      problem: { code: NOTICE_CODES.removed, params: { name: zhOf(name) } },
    });
  }
  const list = new PluginListSource({
    hostId: parts.hostId,
    app: parts.app,
    store: parts.store.store,
    catalog: parts.catalog,
    runtime: {
      loadProblems: () => plugins.loadProblems(),
      isShadowedByRepo: (id) => plugins.isShadowedByRepo(id),
      activationOf: (id) => plugins.activationOf(id),
      capabilityOf: (id) => plugins.capabilityOf(id),
      onChange: (listener) => {
        const stopRegistry = plugins.onRegistryChange(listener);
        const stopLoadProblems = plugins.onLoadProblemsChange(listener);
        return () => {
          stopRegistry();
          stopLoadProblems();
        };
      },
    },
    queue,
    notices,
    now: () => timers.now(),
  });
  const operations = new PluginOperations({
    store: parts.store,
    plugins,
    catalog: parts.catalog,
    downloads: parts.downloads,
    feed: parts.feed,
    queue,
    cards,
    notices,
    list,
    timers,
    logger: parts.logger,
  });
  return { operations, list, cards, queue };
}
