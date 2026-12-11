import {
  clipboardFailureOf,
  defineModel,
  hostIdSchema,
  RemoteError,
  z,
  type CommandContext,
  type ClipboardErrorCode,
  type Context,
  type HostRef,
  type HostConnectionState,
} from '@openatelier/sdk';
import manifest from '../../../plugin.json' with { type: 'json' };
import { counterContract } from '../../shared/index.ts';

/** 计数来自后台话题；连接、这台 host 上有没有登记这个插件来自这张卡指定的 host。 */
export interface CounterState {
  readonly count: number | null;
  /** 这台 host 的注册表里有这个插件（后台部分在它那里）。 */
  readonly isRegistered: boolean;
  readonly connectionState: HostConnectionState;
  readonly canIncrement: boolean;
  readonly hasFailure: boolean;
  readonly copyFailure: ClipboardErrorCode | null;
}

function connectionStateOf(ctx: Context, params: HostRef) {
  const host = ctx.hosts.get(params.hostId);
  const connectionState = host?.state ?? 'connecting';
  const isRegistered = host?.plugins?.some((plugin) => plugin.id === manifest.id) ?? false;
  const isOnline = connectionState === 'online';
  return { isRegistered, connectionState, canIncrement: isOnline && isRegistered };
}

/** 带后台的计数模型：同一个前端插件可开多张卡，每张明确指定 hostId。 */
export const counterModel = defineModel({
  type: counterContract.name,
  params: z.object({ hostId: hostIdSchema }),
  commands: {
    copyCount: {
      input: z.object({}),
      output: z.void(),
      visibility: 'internal',
      // 只改系统剪贴板，不改应用里的数据，只读窗口也能拷。
      risk: 'read',
      runsInGesture: true,
      describe: '把当前显示的计数拷贝到系统剪贴板',
    },
    holdQueue: {
      input: z.object({}),
      output: z.void(),
      visibility: 'internal',
      risk: 'read',
      describe:
        '测试用：一直不结束，到这张卡关掉为止；占着命令队列，看要用户手势的命令会不会排在它后面',
    },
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
    const state: CounterState = {
      count: null,
      hasFailure: false,
      copyFailure: null,
      ...connectionStateOf(ctx, params),
    };
    return {
      state,
      start(self: CommandContext<CounterState>) {
        const stopWatching = ctx.hosts.subscribe(() => {
          const connection = connectionStateOf(ctx, params);
          const previous = self.getState();
          const hasOnlineChanged =
            (connection.connectionState === 'online') !== (previous.connectionState === 'online');
          const hasConnectionChanged =
            connection.isRegistered !== previous.isRegistered || hasOnlineChanged;
          self.setState({
            ...previous,
            ...connection,
            hasFailure: hasConnectionChanged ? false : previous.hasFailure,
            count: connection.canIncrement ? previous.count : null,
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
        copyCount: async (_input, self) => {
          const { count } = self.getState();
          if (count === null) {
            return;
          }
          try {
            await ctx.clipboard.writeText(String(count));
            self.setState({ ...self.getState(), copyFailure: null });
          } catch (error) {
            if (!(error instanceof RemoteError)) {
              throw error;
            }
            self.setState({ ...self.getState(), copyFailure: clipboardFailureOf(error) });
          }
        },
        holdQueue: async (_input, self) => {
          await new Promise<void>((resolve) => self.signal.onCancel(resolve));
        },
        increment: async (_input, self) => {
          try {
            await proxy.call('increment', params);
          } catch (error) {
            if (!(error instanceof RemoteError)) {
              throw error;
            }
            self.setState({ ...self.getState(), hasFailure: true });
          }
          return {};
        },
      },
    };
  },
});
