import type { DisplayText, HostId, PluginList } from '@openatelier/protocol';
import type { Logger } from 'cordis';
import type { HostTimers } from '../../timers.ts';
import type { PluginService, PluginServiceStore } from '../plugin-service.ts';
import type { AppliedSeed } from '../seeds/seed-store.ts';
import { OperationQueue } from './operation-queue.ts';
import { PendingCards } from './pending-cards.ts';
import type { PluginCatalog } from './plugin-catalog.ts';
import type { PluginDownloads } from './plugin-downloads.ts';
import { PluginListSource } from './plugin-list.ts';
import { PluginNotices, startupNoticesOf } from './plugin-notices.ts';
import { PluginOperations, type PluginOperationsParts } from './plugin-operations.ts';

/** 「界面插件」页签那一摊（需求 0254）：会改东西的操作、插件列表、等确认的卡、操作队列。 */
export interface PluginMarket {
  readonly operations: PluginOperations;
  readonly list: PluginListSource;
  readonly cards: PendingCards;
  /** 软件换包前关上、打开（K19 经 `host.sock` 接）。 */
  readonly queue: OperationQueue;
  /** host 停的时候收这一摊（见 {@link OperationQueue.stop}），在停插件之前调。 */
  stop(): Promise<void>;
}

/** 搭这一摊要的东西。 */
interface PluginMarketParts {
  readonly hostId: HostId;
  readonly app: PluginList['app'];
  readonly store: PluginServiceStore;
  readonly plugins: PluginService;
  readonly catalog: PluginCatalog;
  readonly downloads: PluginDownloads;
  readonly feed: PluginOperationsParts['feed'];
  /** 这次启动时插件仓的记录读不出、从头重来了（出「插件记录读不出，已经从头重来」的提示，需求 0278）。 */
  readonly isStoreReset: boolean;
  /** 这次启动时移除了的系统插件（出「已不再提供，已移除」的提示）。 */
  readonly removed: readonly { readonly id: string; readonly name: DisplayText }[];
  /** 这次启动换上了软件自带的那一版的系统插件（出「软件带来了…已经换上」的提示，需求 0268）。 */
  readonly applied: readonly AppliedSeed[];
  /** 启动时换回系统插件、坏的那份没能移进废纸篓（挪进了 `trash-pending/`）的个数（需求 0260 一审 S4）。 */
  readonly pendingTrash: number;
  readonly timers: Pick<HostTimers, 'now' | 'schedule'>;
  readonly logger: Pick<Logger, 'warn' | 'info'>;
}

/** 把这一摊搭起来：插件仓这次读得出才有（读不出时装、更新这些都做不了）。 */
export function createPluginMarket(parts: PluginMarketParts): PluginMarket {
  const { plugins, timers } = parts;
  const queue = new OperationQueue(timers);
  const cards = new PendingCards();
  const notices = new PluginNotices(() => timers.now());
  for (const notice of startupNoticesOf(parts)) {
    notices.add(notice);
  }
  const list = new PluginListSource({
    hostId: parts.hostId,
    app: parts.app,
    source: parts.downloads.source(),
    store: parts.store.store,
    catalog: parts.catalog,
    runtime: {
      loadProblems: () => plugins.loadProblems(),
      isShadowedByRepo: (id) => plugins.isShadowedByRepo(id),
      runningProblemOf: (id) => plugins.runningProblemOf(id),
      activationOf: (id) => plugins.activationOf(id),
      isHeldBySafeMode: (kind) => plugins.isHeldBySafeMode(kind),
      capabilityOf: (id) => plugins.capabilityOf(id),
      onChange: (listener) => {
        const stops = [
          plugins.onRegistryChange(listener),
          plugins.onProblemsChange(listener),
          plugins.onActivityChange(listener),
        ];
        return () => {
          for (const stop of stops) {
            stop();
          }
        };
      },
    },
    queue,
    notices,
    now: () => timers.now(),
    seeds: parts.store.seeds,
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
  return { operations, list, cards, queue, stop: () => queue.stop() };
}
