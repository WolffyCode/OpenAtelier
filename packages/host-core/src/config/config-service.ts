import { configContract } from '@openatelier/protocol';
import { assertConfigAccess } from '@openatelier/sdk';
import type { RemoteHub } from '../remote/remote-hub.ts';
import type { HostConfigService } from './host-config.ts';

/**
 * 在 `hub` 上提供配置服务 `config`：客户端按分类订阅、按项改。由 host-core 自己提供，不经插件。后台插件在进程内调的，按壳子
 * 填的调用方核分类权限（核心分类只有系统插件能写，插件分类只有自己能读写，需求 0050、0252 一审 M4）。
 */
export function provideConfigService(hub: RemoteHub, config: HostConfigService): void {
  hub.provide(configContract, {
    methods: {
      update: async ({ category, changes }, call) => {
        assertConfigAccess(category, 'write', call.caller);
        await config.category(category).update(changes);
        return {};
      },
    },
    topics: {
      values: async (args, request, sink) => {
        assertConfigAccess(args.category, 'read', request.caller);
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
