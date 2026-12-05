import { hostContract } from '@openatelier/protocol';
import type { RemoteHub } from './remote-hub.ts';

/**
 * host 自己的服务，跟插件提供的走同一个 `provide`，所以 `welcome.services` 和 `host.status` 里也有它。
 * `status` 话题开场是现在各服务的可用状态，服务表一变就推一份新的整份。
 */
export function provideHostService(hub: RemoteHub): void {
  hub.provide(hostContract, {
    methods: {},
    topics: {
      status: async (_args, _request, sink) => {
        const stopWatching = hub.onChange(() => sink.push({ services: hub.statuses() }));
        return {
          opening: { mode: 'snapshot', data: { services: hub.statuses() } },
          dispose: stopWatching,
        };
      },
    },
  });
}
