import { appUpdateContract } from '@openatelier/protocol';
import type { RemoteHub } from '../remote/remote-hub.ts';
import type { AppUpdateService } from './app-update-service.ts';

/** 在 hub 上提供 `appUpdate`（核心服务，需求 0225）：状态话题开场和每次变化都推整份。 */
export function provideAppUpdateService(hub: RemoteHub, service: AppUpdateService): void {
  hub.provide(appUpdateContract, {
    methods: {
      check: async ({ isManual }) => {
        await service.check(isManual);
        return {};
      },
      download: async () => {
        await service.download();
        return {};
      },
      cancelDownload: () => {
        service.cancelDownload();
        return Promise.resolve({});
      },
      retry: async () => {
        await service.retry();
        return {};
      },
      skip: async ({ version }) => {
        await service.skip(version);
        return {};
      },
      dismiss: async () => {
        await service.dismiss();
        return {};
      },
    },
    topics: {
      state: (_args, _request, sink) => {
        const stopWatching = service.onChange((state) => sink.push(state));
        return Promise.resolve({
          opening: { mode: 'snapshot', data: service.state() },
          dispose: stopWatching,
        });
      },
    },
  });
}
