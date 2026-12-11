import {
  stateContract,
  type HostPluginContext,
  type StateSnapshot,
  type TopicSink,
} from '@openatelier/sdk';
import { countState, counterContract } from '../shared/index.ts';

type CountSink = TopicSink<typeof counterContract.topics.count>;
type StateContract = typeof stateContract;

// 状态里存的就是数；读不出的当 0（跟这份状态的默认值一样）
function countOf(snapshot: StateSnapshot): number {
  const parsed = countState.schema.safeParse(snapshot.value);
  return parsed.success ? parsed.data : 0;
}

/**
 * 提供计数器。数不放在内存里，记在这个插件的状态里（经内核的状态服务）：插件停用再启用、host 重启都还在；这份状态被谁改了
 * （协议、别的后台代码）都推给订阅方。
 */
export function apply(ctx: HostPluginContext): void {
  const state = ctx.services.use<StateContract>(stateContract.name);
  const ref = { plugin: ctx.self.id, name: countState.name };
  const sinks = new Set<CountSink>();
  let count = 0;
  const accept = (snapshot: StateSnapshot): void => {
    count = countOf(snapshot);
    for (const sink of sinks) {
      sink.push({ count });
    }
  };
  state.subscribe('changes', ref, {
    onOpening: ({ data }) => accept(data),
    onEvent: (data) => accept(data),
  });
  ctx.services.provide(counterContract, {
    methods: {
      increment: async () => {
        const latest = await state.call('get', ref);
        const next = countOf(latest) + 1;
        await state.call('update', { ...ref, value: next, expectedRevision: latest.revision });
        return { count: next };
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
