import { pluginsContract, RemoteError, type RegistryEntry } from '@openatelier/protocol';
import type { ServiceImplementation } from '@openatelier/sdk';
import type { Logger } from 'cordis';
import type { RemoteHub } from '../remote/remote-hub.ts';
import { watchPluginList } from './market/plugin-list.ts';
import type { PluginMarket } from './market/plugin-market.ts';
import { pluginLogOf } from './plugin-log.ts';
import type { PluginService } from './plugin-service.ts';

// 注册表的增量：按 id 比，整条变了的放 changed，不在了的放 removed
function registryChanges(
  before: readonly RegistryEntry[],
  after: readonly RegistryEntry[],
): { changed: RegistryEntry[]; removed: string[] } {
  const previous = new Map(before.map((entry) => [entry.id, JSON.stringify(entry)]));
  const remaining = new Set(after.map(({ id }) => id));
  return {
    changed: after.filter((entry) => previous.get(entry.id) !== JSON.stringify(entry)),
    removed: before.map(({ id }) => id).filter((id) => !remaining.has(id)),
  };
}

// 插件仓这次读不出：「界面插件」那一摊都没有，会改插件仓的操作、列表、卡一律回不可用
function marketOrRefuse(market: PluginMarket | undefined): PluginMarket {
  if (market === undefined) {
    throw new RemoteError({ code: 'UNAVAILABLE', message: '插件仓这次读不出，先重启软件' });
  }
  return market;
}

type PluginsMethods = ServiceImplementation<typeof pluginsContract>['methods'];

/** 「界面插件」那一摊的方法：会改插件仓的操作交给 `PluginOperations`；看日志读 host 的日志文件（需求 0257）。 */
function marketMethodsOf(
  market: PluginMarket | undefined,
  logFile: string,
): Omit<PluginsMethods, 'activate' | 'reportPageStart' | 'reportFirstFrame'> {
  const operations = () => marketOrRefuse(market).operations;
  return {
    check: async () => {
      await operations().check();
      return {};
    },
    install: ({ ids }) => operations().install(ids),
    update: ({ ids }) => operations().update(ids),
    reinstall: ({ id }) => operations().reinstall(id),
    importLocal: ({ source }) => operations().importLocal(source),
    rollback: ({ id }) => operations().rollback(id),
    restoreBundled: ({ ids }) => operations().restoreBundled(ids),
    uninstall: ({ id }) => operations().uninstall(id),
    confirm: async ({ cardId, unchecked, shouldTrashData }) => {
      await operations().confirm(cardId, {
        unchecked,
        ...(shouldTrashData === undefined ? {} : { shouldTrashData }),
      });
      return {};
    },
    cancel: async ({ operationId }) => {
      operations().cancel(operationId);
      return {};
    },
    setEnabled: async ({ id, enabled }) => {
      await operations().setEnabled(id, enabled);
      return {};
    },
    reload: async ({ id }) => {
      await operations().reload(id);
      return {};
    },
    dismissUninstalled: async ({ id }) => {
      await operations().dismissUninstalled(id);
      return {};
    },
    readLog: ({ id }) => pluginLogOf(logFile, id),
    dismissNotice: async ({ noticeId }) => {
      operations().dismissNotice(noticeId);
      return {};
    },
  };
}

/**
 * 内核服务 `openatelier.shell/plugins`（需求 0242、0250、0254、0265）：`registry` 话题开场是整份注册表，之后推增量；`activate`、
 * `reportPageStart`、`reportFirstFrame` 交给插件服务；装、更新、退回、卸载、确认、取消、停用启用、重新加载、列表、确认卡交给「界面插件」那一摊。
 * 跟插件提供的服务走同一个 `provide`。
 */
export function providePluginsService(
  hub: RemoteHub,
  parts: {
    readonly plugins: PluginService;
    readonly market: PluginMarket | undefined;
    /** host 的日志文件：`readLog` 从里面挑行。 */
    readonly logFile: string;
    readonly logger: Pick<Logger, 'warn'>;
  },
): void {
  const { plugins, market, logFile } = parts;
  hub.provide(pluginsContract, {
    methods: {
      ...marketMethodsOf(market, logFile),
      activate: async ({ id }) => {
        await plugins.activate(id);
        return {};
      },
      reportPageStart: async (report, call) => ({
        reload: await plugins.notePageStart(report, call.windowId),
      }),
      reportFirstFrame: async ({ groupId, id, version, generation }, call) => {
        await plugins.noteFirstFrame(call.windowId, { groupId, id, version, generation });
        return {};
      },
    },
    topics: {
      registry: async (_args, _request, sink) => {
        let reported = plugins.registry();
        const stopWatching = plugins.onRegistryChange((entries) => {
          sink.push(registryChanges(reported, entries));
          reported = [...entries];
        });
        return { opening: { mode: 'snapshot', data: reported }, dispose: stopWatching };
      },
      list: async (_args, _request, sink) => {
        const { opening, dispose } = await watchPluginList(
          marketOrRefuse(market).list,
          (changes) => sink.push(changes),
          parts.logger,
        );
        return { opening: { mode: 'snapshot', data: opening }, dispose };
      },
      confirmCards: async (_args, _request, sink) => {
        const { cards } = marketOrRefuse(market);
        const dispose = cards.onChange((changes) =>
          sink.push({ changed: [...changes.changed], removed: [...changes.removed] }),
        );
        return { opening: { mode: 'snapshot', data: cards.list() }, dispose };
      },
    },
  });
}
