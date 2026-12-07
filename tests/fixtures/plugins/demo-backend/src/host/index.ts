import type { Context, TopicSink } from '@openatelier/sdk';
import { counterContract } from '../shared/index.ts';

type CountSink = TopicSink<typeof counterContract.topics.count>;

/** 要等 `ctx.remote` 就绪。 */
export const inject = ['remote'];

/** 提供计数器：数放在内存里，插件停了就没了。 */
export function apply(ctx: Context): void {
  let count = 0;
  const sinks = new Set<CountSink>();
  ctx.remote.provide(counterContract, {
    methods: {
      increment: async () => {
        count += 1;
        for (const sink of sinks) {
          sink.push({ count });
        }
        return { count };
      },
    },
    topics: {
      count: async (_args, _request, sink) => {
        sinks.add(sink);
        return {
          opening: { mode: 'snapshot', data: { count } },
          dispose: () => {
            sinks.delete(sink);
          },
        };
      },
    },
  });
}
