import { pluginsContract, RemoteError, type RegistryEntry } from '@openatelier/protocol';
import type { RemoteHub } from '../remote/remote-hub.ts';
import type { PluginOperations } from './market/plugin-operations.ts';
import type { PluginService } from './plugin-service.ts';

// 导入是 K10、打开日志是 K11（需求 0254 出入第 2 条）；装、更新这些还在写
function notYet(what: string): never {
  throw new RemoteError({ code: 'UNAVAILABLE', message: `这一版还没有：${what}` });
}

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

/**
 * 内核服务 `openatelier.shell/plugins`（需求 0242）：`registry` 话题开场是整份注册表，之后推增量；`activate`（页面带起后台部分）、
 * `reportPageStart`（页面报前端部分起没起好）交给插件服务（需求 0250）；别的方法回「这一版还没有」。跟插件提供的服务走同一个 `provide`。
 */
export function providePluginsService(
  hub: RemoteHub,
  plugins: PluginService,
  operations: PluginOperations | undefined,
): void {
  // 插件仓这次读不出：会改插件仓的操作都做不了
  const operationsOrRefuse = (): PluginOperations => {
    if (operations === undefined) {
      throw new RemoteError({ code: 'UNAVAILABLE', message: '插件仓这次读不出，先重启软件' });
    }
    return operations;
  };
  hub.provide(pluginsContract, {
    methods: {
      check: () => notYet('检查插件更新'),
      install: () => notYet('装插件'),
      update: () => notYet('更新插件'),
      importLocal: () => notYet('导入插件'),
      rollback: () => notYet('回到上一个版本'),
      uninstall: () => notYet('卸载插件'),
      confirm: () => notYet('确认卡'),
      cancel: () => notYet('取消操作'),
      setEnabled: async ({ id, enabled }) => {
        await operationsOrRefuse().setEnabled(id, enabled);
        return {};
      },
      reload: async ({ id }) => {
        await operationsOrRefuse().reload(id);
        return {};
      },
      dismissUninstalled: () => notYet('市场里不再显示'),
      openLog: () => notYet('打开插件日志'),
      dismissNotice: () => notYet('关掉插件提示'),
      activate: async ({ id }) => {
        await plugins.activate(id);
        return {};
      },
      reportPageStart: async (report) => {
        await plugins.notePageStart(report);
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
      list: () => notYet('插件列表'),
      confirmCards: () => notYet('确认卡'),
    },
  });
}
