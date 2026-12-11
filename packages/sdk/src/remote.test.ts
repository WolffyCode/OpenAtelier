import { describe, expect, test } from 'vitest';
import {
  agentsContract,
  clientIdSchema,
  createCancellation,
  defineRpc,
  defineService,
  defineTopic,
  z,
  type ServiceContract,
  type ServiceImplementation,
  type TopicSink,
  type TopicSpec,
} from './index.ts';

// 一个最简的 remote：只够在测试里经契约调一次方法、开一次订阅；真的分发、积压、续订在 host-core。
// 实现按方法名放进不带泛型的登记表，跟 host-core 的做法一样
function createMemoryRemote(
  contract: ServiceContract,
  implementation: ServiceImplementation<ServiceContract>,
) {
  const call = {
    clientId: clientIdSchema.parse('test-client'),
    signal: createCancellation().signal,
  };
  return {
    async invoke(member: string, input: unknown): Promise<unknown> {
      const spec = contract.methods[member];
      const method = implementation.methods[member];
      if (spec === undefined || method === undefined) {
        throw new Error(`没有 ${member}`);
      }
      return spec.output.parse(await method(spec.input.parse(input), call));
    },
    async subscribe(member: string, args: unknown, onEvent: (event: unknown) => void) {
      const spec = contract.topics[member];
      const topic = implementation.topics[member];
      if (spec === undefined || topic === undefined) {
        throw new Error(`没有 ${member}`);
      }
      const sink: TopicSink<TopicSpec> = {
        push: (event) => onEvent(spec.event.parse(event)),
        refresh: (event) => onEvent(spec.event.parse(event)),
        reset: () => undefined,
      };
      return topic(spec.args.parse(args), { cursor: undefined }, sink);
    },
  };
}

const counterContract = defineService('counter', {
  version: '1.0',
  methods: {
    add: defineRpc({
      input: z.object({ by: z.number().int() }),
      output: z.object({ total: z.number() }),
      risk: 'safe',
      describe: '加一个数',
    }),
  },
  topics: {
    totals: defineTopic({
      args: z.object({}),
      snapshot: z.object({ total: z.number() }),
      event: z.object({ total: z.number() }),
      sequence: 'host',
      describe: '总数的变化',
    }),
  },
});

function createCounter(): ServiceImplementation<typeof counterContract> {
  let total = 0;
  const sinks = new Set<TopicSink<typeof counterContract.topics.totals>>();
  return {
    methods: {
      add: async ({ by }) => {
        total += by;
        for (const sink of sinks) {
          sink.push({ total });
        }
        return { total };
      },
    },
    topics: {
      totals: async (_args, _request, sink) => {
        sinks.add(sink);
        return {
          opening: { mode: 'snapshot', data: { total } },
          dispose: () => sinks.delete(sink),
        };
      },
    },
  };
}

describe('插件后台半按契约写实现', () => {
  test('经契约调方法、开订阅，订阅收到之后的变化', async () => {
    const remote = createMemoryRemote(counterContract, createCounter());
    const events: unknown[] = [];
    const subscription = await remote.subscribe('totals', {}, (event) => events.push(event));
    expect(subscription.opening.data).toEqual({ total: 0 });
    await expect(remote.invoke('add', { by: 2 })).resolves.toEqual({ total: 2 });
    subscription.dispose();
    await remote.invoke('add', { by: 1 });
    expect(events).toEqual([{ total: 2 }]);
  });

  test('入参不合 schema 时实现收不到', async () => {
    const remote = createMemoryRemote(counterContract, createCounter());
    await expect(remote.invoke('add', { by: 'two' })).rejects.toThrow(/expected number/);
  });

  test('sdk 转导出全部契约：插件只依赖 sdk 就能拿到对话服务', () => {
    expect(agentsContract.name).toBe('agents');
  });

  test('写错入参、出参或者漏了方法时类型检查报错', () => {
    const wrong: ServiceImplementation<typeof counterContract> = {
      methods: {
        // @ts-expect-error 出参少了 total
        add: async () => ({}),
      },
      topics: {
        totals: async (_args, _request, sink) => {
          // @ts-expect-error 增量的 total 应该是数字
          sink.push({ total: 'x' });
          return { opening: { mode: 'snapshot', data: { total: 0 } }, dispose: () => undefined };
        },
      },
    };
    const noMethods = {};
    // @ts-expect-error 少了 add
    const missing: ServiceImplementation<typeof counterContract>['methods'] = noMethods;
    expect(missing).toEqual({});
    expect(Object.keys(wrong.topics)).toEqual(['totals']);
  });
});
