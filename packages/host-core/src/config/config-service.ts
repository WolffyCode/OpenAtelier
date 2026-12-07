import { configContract } from '@openatelier/protocol';
import type { RemoteHub } from '../remote/remote-hub.ts';
import type { HostConfigService } from './host-config.ts';

/** 在 `hub` 上提供配置服务 `config`：客户端按分类订阅、按项改。由 host-core 自己提供，不经插件。 */
export function provideConfigService(hub: RemoteHub, config: HostConfigService): void {
  hub.provide(configContract, {
    methods: {
      update: async ({ category, changes }) => {
        await config.category(category).update(changes);
        return {};
      },
    },
    topics: {
      values: async (args, _request, sink) => {
        const category = config.category(args.category);
        const stopWatching = category.subscribe(() => sink.push(category.state()));
        const stopRemoval = config.onRemoved((name) => {
          if (name === args.category) {
            sink.reset();
          }
        });
        return {
          opening: { mode: 'snapshot', data: category.state() },
          dispose: () => {
            stopWatching();
            stopRemoval();
          },
        };
      },
    },
  });
}
