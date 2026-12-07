import { pluginsContract } from '@openatelier/protocol';
import type { RemoteHub } from '../remote/remote-hub.ts';
import type { PluginService } from './plugin-service.ts';

/**
 * host 的 `plugins` 服务（需求 0107）：`installed` 话题开场是整份、之后每次变化推变了的那个插件；`setEnabled`、
 * `reload` 交给插件服务。跟插件提供的服务走同一个 `provide`。
 */
export function providePluginsService(hub: RemoteHub, plugins: PluginService): void {
  hub.provide(pluginsContract, {
    methods: {
      setEnabled: async ({ id, enabled }) => {
        await plugins.setEnabled(id, enabled);
        return {};
      },
      reload: async ({ id }) => {
        await plugins.reload(id);
        return {};
      },
    },
    topics: {
      installed: async (_args, _request, sink) => {
        const stopWatching = plugins.onChange((plugin) => {
          sink.push({ changed: [plugin], removed: [] });
        });
        return {
          opening: { mode: 'snapshot', data: { plugins: plugins.infos() } },
          dispose: stopWatching,
        };
      },
    },
  });
}
