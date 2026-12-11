import {
  pluginsContract,
  type HostId,
  type MarketPlugin,
  type PluginId,
} from '@openatelier/protocol';
import type { TopicHandle } from '@openatelier/sdk';
import type { Context } from 'cordis';
import type { ListedPlugin, PluginTable } from './plugin-table.ts';

function listedOf(plugin: MarketPlugin): ListedPlugin {
  return { id: plugin.id, name: plugin.name, state: plugin.state };
}

/**
 * 页面跟着本机 host 的插件列表（`openatelier.shell/plugins` 的 `list` 话题，需求 0255）：把每个插件的名字和状态交给插件表，
 * 页签的占位按它写「已停用」「在更新」和插件名。本机 host 换了就改订新的那台；断线重连由订阅自己续上。
 */
export function followPluginList(ctx: Context, pluginTable: PluginTable): void {
  ctx.inject(['hosts'], (scope) => {
    let followed: { readonly hostId: HostId; readonly handle: TopicHandle } | undefined;
    const follow = (): void => {
      const hostId = scope.hosts.local()?.hostId ?? null;
      if (hostId === (followed?.hostId ?? null)) {
        return;
      }
      followed?.handle.close();
      followed = undefined;
      pluginTable.applyList([]);
      if (hostId === null) {
        return;
      }
      let plugins = new Map<PluginId, ListedPlugin>();
      const publish = (): void => pluginTable.applyList([...plugins.values()]);
      const handle = scope.hosts.proxy(pluginsContract).watch(
        'list',
        { hostId },
        {
          onOpening: ({ data }) => {
            plugins = new Map(data.plugins.map((plugin) => [plugin.id, listedOf(plugin)]));
            publish();
          },
          onEvent: ({ changed, removed }) => {
            for (const plugin of changed) {
              plugins.set(plugin.id, listedOf(plugin));
            }
            for (const id of removed) {
              plugins.delete(id);
            }
            publish();
          },
        },
      );
      followed = { hostId, handle };
    };
    scope.effect(() => {
      const stopWatching = scope.hosts.subscribe(follow);
      follow();
      return () => {
        stopWatching();
        followed?.handle.close();
      };
    }, 'plugins.list');
  });
}
