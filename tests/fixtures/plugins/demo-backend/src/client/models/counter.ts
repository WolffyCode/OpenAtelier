import {
  defineModel,
  hostIdSchema,
  pluginLinkOf,
  z,
  type CommandContext,
  type Context,
  type HostRef,
  type PluginLink,
} from '@openatelier/sdk';
import manifest from '../../../plugin.json' with { type: 'json' };
import { counterContract } from '../../shared/index.ts';

/** 计数来自后台话题；连接与两半关系来自这张卡指定的 host。 */
export interface CounterState {
  readonly count: number | null;
  readonly link: PluginLink;
  readonly isOnline: boolean;
  readonly pageContract: number;
  readonly hostContract: number | null;
  readonly hasFailure: boolean;
}

function connectionState(ctx: Context, params: HostRef) {
  const host = ctx.hosts.get(params.hostId);
  return {
    link: pluginLinkOf(host?.plugins ?? null, manifest.id, manifest.contract),
    isOnline: host?.state === 'online',
    pageContract: manifest.contract,
    hostContract: host?.plugins?.find((plugin) => plugin.id === manifest.id)?.contract ?? null,
  };
}

/** 带后台的计数模型：同一个前端插件可开多张卡，每张明确指定 hostId。 */
export const counterModel = defineModel({
  type: counterContract.name,
  params: z.object({ hostId: hostIdSchema }),
  commands: {
    increment: {
      input: z.object({}),
      output: z.object({}),
      visibility: 'public',
      risk: 'safe',
      describe: '让这张卡指定的 host 把计数加一',
    },
  },
  create(ctx: Context, params: HostRef) {
    const proxy = ctx.hosts.proxy(counterContract);
    const state: CounterState = { count: null, hasFailure: false, ...connectionState(ctx, params) };
    return {
      state,
      start(self: CommandContext<CounterState>) {
        const stopWatching = ctx.hosts.subscribe(() => {
          const connection = connectionState(ctx, params);
          const canReceive =
            connection.isOnline && (connection.link === 'linked' || connection.link === 'unknown');
          self.setState({
            ...self.getState(),
            ...connection,
            hasFailure: false,
            count: canReceive ? self.getState().count : null,
          });
        });
        const receive = ({ count }: { count: number }) =>
          self.setState({ ...self.getState(), count, hasFailure: false });
        const handle = proxy.watch('count', params, {
          onOpening: ({ data }) => receive(data),
          onEvent: receive,
          onClosed: () => self.setState({ ...self.getState(), hasFailure: true }),
        });
        self.signal.onCancel(() => {
          stopWatching();
          handle.close();
        });
      },
      commands: {
        increment: async (_input, self) => {
          try {
            await proxy.call('increment', params);
          } catch {
            // 失败转为卡片可见状态；计数只信后台话题，不用失败的调用猜结果。
            self.setState({ ...self.getState(), hasFailure: true });
          }
          return {};
        },
      },
    };
  },
});
