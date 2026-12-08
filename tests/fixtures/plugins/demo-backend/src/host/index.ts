import type { Context, TopicSink } from '@openatelier/sdk';
import { countState, counterContract } from '../shared/index.ts';

type CountSink = TopicSink<typeof counterContract.topics.count>;

/** 要等 `ctx.remote` 和 `ctx.state` 就绪。 */
export const inject = ['remote', 'state'];

/**
 * 提供计数器。数不放在内存里，记在这个插件的状态里：插件停用再启用、host 重启都还在；这份状态被谁改了（协议、
 * 别的后台代码）都推给订阅方。
 */
export function apply(ctx: Context): void {
  const sinks = new Set<CountSink>();
  const push = (): void => {
    const count = ctx.state.get(countState);
    for (const sink of sinks) {
      sink.push({ count });
    }
  };
  // 登记在这个 fiber 上：插件停了自动取消
  ctx.state.watch(countState, push);
  ctx.remote.provide(counterContract, {
    methods: {
      increment: async () => {
        await ctx.state.update(countState, (count) => count + 1);
        return { count: ctx.state.get(countState) };
      },
    },
    topics: {
      count: async (_args, _request, sink) => {
        sinks.add(sink);
        return {
          opening: { mode: 'snapshot', data: { count: ctx.state.get(countState) } },
          dispose: () => {
            sinks.delete(sink);
          },
        };
      },
    },
  });
}
