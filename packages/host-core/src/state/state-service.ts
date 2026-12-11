import { RemoteError, stateContract } from '@openatelier/protocol';
import { parseStateValue, type PluginCaller } from '@openatelier/sdk';
import type { RemoteHub } from '../remote/remote-hub.ts';
import type { HostStateService } from './host-state.ts';

// 后台插件在进程内调时壳子填了调用方：只能动自己的状态，入参里自报别的插件 id 的拒（需求 0252 一审 M4）
function assertOwnState(plugin: string, caller: PluginCaller | undefined): void {
  if (caller === undefined || caller.id === plugin) {
    return;
  }
  throw new RemoteError({
    code: 'PERMISSION_DENIED',
    message: `插件 ${caller.id} 不能读写插件 ${plugin} 的状态`,
  });
}

/**
 * host 的 `state` 服务（需求 0110）：`get`、`update`、`changes` 都按「插件 id + 状态名」找登记着的条目，没登记的
 * （没装、不该跑、没声明这个名字）回 `NOT_FOUND`。经连接来的，`plugin` 是页面的框架按调用方填的；后台插件在进程内调的，
 * 按壳子填的调用方核，跟 `plugin` 不一样就拒。
 */
export function provideStateService(hub: RemoteHub, state: HostStateService): void {
  hub.provide(stateContract, {
    methods: {
      get: async ({ plugin, name }, call) => {
        assertOwnState(plugin, call.caller);
        return state.entry(plugin, name).snapshot();
      },
      update: async ({ plugin, name, value, expectedRevision }, call) => {
        assertOwnState(plugin, call.caller);
        const entry = state.entry(plugin, name);
        const { revision } = await entry.change((current) => {
          if (current.revision !== expectedRevision) {
            throw new RemoteError({
              code: 'CONFLICT',
              message: `状态 ${entry.id} 刚被别人改过：现在是第 ${current.revision} 次改动，拿来改的是第 ${expectedRevision} 次的`,
              details: { expectedRevision, revision: current.revision },
            });
          }
          return parseStateValue(entry.definition(), value);
        });
        return { revision };
      },
    },
    topics: {
      changes: async ({ plugin, name }, request, sink) => {
        assertOwnState(plugin, request.caller);
        // 先找条目再听撤销。没登记的在这里就带着 NOT_FOUND 关掉，不给撤销监听添东西；
        // 找到以后到听上撤销之间没有 await，中间撤不了
        const entry = state.entry(plugin, name);
        const stopRemoval = state.onRemoved((owner, removed) => {
          if (owner === plugin && removed === name) {
            sink.reset();
          }
        });
        const stopWatching = entry.subscribe(() => sink.push(entry.snapshot()));
        return {
          opening: { mode: 'snapshot', data: entry.snapshot() },
          dispose: () => {
            stopWatching();
            stopRemoval();
          },
        };
      },
    },
  });
}
