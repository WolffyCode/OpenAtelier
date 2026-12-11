// 测试用的示例服务：只给 host 契约测试用，测试入口直接挂在 host 上（不经插件，见 host-core 的 HostOptions.testServices）。
// 两个服务：`example`（被测的，带方法、source 话题、host 话题）和 `exampleControl`（测试用来改 `example` 的状态、查计数）。
import { randomUUID } from 'node:crypto';
import {
  defineRpc,
  defineService,
  defineTopic,
  RemoteError,
  serviceStatusSchema,
  z,
  type Context,
  type Cursor,
  type ServiceImplementation,
  type TopicOpening,
  type TopicSink,
} from '@openatelier/sdk';
import { testOnlyServices, type KernelServiceTable } from '@openatelier/host-core/test-services';

const itemSchema = z.object({ seq: z.number().int(), text: z.string() });

/** 被测的示例服务。 */
export const exampleContract = defineService('example', {
  version: '1.0',
  methods: {
    echo: defineRpc({
      input: z.object({ text: z.string() }),
      output: z.object({ text: z.string() }),
      risk: 'read',
      describe: '原样返回',
    }),
    fail: defineRpc({
      input: z.object({ how: z.enum(['remote-error', 'throw', 'bad-output']) }),
      // 出参要求非空，bad-output 回空串：类型上过得去、schema 上不合
      output: z.object({ text: z.string().min(1) }),
      risk: 'read',
      describe: '按要求出错',
    }),
    append: defineRpc({
      input: z.object({ text: z.string() }),
      output: z.object({ seq: z.number().int() }),
      risk: 'safe',
      describe: '往条目流里加一条',
    }),
    revise: defineRpc({
      input: z.object({ seq: z.number().int(), text: z.string() }),
      output: z.object({}),
      risk: 'safe',
      describe: '改条目流里已有的一条的文字：不占新的 seq，按原地刷新推给订阅方',
    }),
    restartItems: defineRpc({
      input: z.object({}),
      output: z.object({ epoch: z.string() }),
      risk: 'safe',
      describe: '条目流换一个 epoch，订阅方收到 sub.reset',
    }),
    wait: defineRpc({
      input: z.object({ tag: z.string() }),
      output: z.object({}),
      risk: 'read',
      describe: '一直等到被取消；带这个标签计数，取消一次撤一次',
    }),
    burst: defineRpc({
      input: z.object({ count: z.number().int().positive(), size: z.number().int().nonnegative() }),
      output: z.object({ count: z.number().int() }),
      risk: 'read',
      describe: '一口气往计数话题推很多条',
    }),
  },
  topics: {
    items: defineTopic({
      args: z.object({
        tag: z.string().optional(),
        appendWhileOpening: z.number().int().nonnegative().optional(),
      }),
      snapshot: z.object({ items: z.array(itemSchema) }),
      event: itemSchema,
      sequence: 'source',
      describe: '按序号的条目流',
    }),
    ticks: defineTopic({
      args: z.object({ tag: z.string().optional() }),
      snapshot: z.object({ count: z.number().int() }),
      event: z.object({ count: z.number().int(), padding: z.string() }),
      sequence: 'host',
      describe: '计数，由 host 编号',
    }),
  },
});

/** 测试用来控制示例服务的服务。 */
export const exampleControlContract = defineService('exampleControl', {
  version: '1.0',
  methods: {
    setStatus: defineRpc({
      input: serviceStatusSchema,
      output: z.object({}),
      risk: 'privileged',
      describe: '改 example 服务的可用状态',
    }),
    stats: defineRpc({
      input: z.object({ tag: z.string() }),
      output: z.object({ live: z.number().int(), disposed: z.number().int() }),
      risk: 'read',
      describe: '带这个标签的订阅现在有几条、撤过几条；每个用例用自己的标签，互不干扰',
    }),
    hangOnStop: defineRpc({
      input: z.object({}),
      output: z.object({}),
      risk: 'privileged',
      describe: '让这个插件停的时候永远停不完',
    }),
    environment: defineRpc({
      input: z.object({}),
      output: z.object({ names: z.array(z.string()) }),
      risk: 'read',
      describe: 'host 进程里还剩哪些 OPENATELIER_ 开头的环境变量',
    }),
  },
  topics: {},
});

/** 测试里会让实现抛的异常文字：断言它没被送到客户端、进了日志。 */
export const SECRET_FAILURE_TEXT = '示例实现的内部细节 /secret/path';

type ItemSink = TopicSink<typeof exampleContract.topics.items>;
type TickSink = TopicSink<typeof exampleContract.topics.ticks>;
type ItemsOpening = TopicOpening<typeof exampleContract.topics.items>;

class ExampleState {
  epoch = randomUUID();
  items: { seq: number; text: string }[] = [];
  ticks = 0;
  isHangingOnStop = false;
  readonly itemSinks = new Set<ItemSink>();
  readonly tickSinks = new Set<TickSink>();
  private readonly counts = new Map<string, { live: number; disposed: number }>();

  /** 记一条带 `tag` 的订阅开了；返回它撤掉时要调的。 */
  track(tag: string | undefined): () => void {
    const counts = this.countsOf(tag ?? '');
    counts.live += 1;
    this.counts.set(tag ?? '', counts);
    return () => {
      counts.live -= 1;
      counts.disposed += 1;
    };
  }

  countsOf(tag: string): { live: number; disposed: number } {
    return this.counts.get(tag) ?? { live: 0, disposed: 0 };
  }

  get head(): number {
    return this.items.at(-1)?.seq ?? 0;
  }

  append(text: string): number {
    const item = { seq: this.head + 1, text };
    this.items.push(item);
    for (const sink of this.itemSinks) {
      sink.push(item, { epoch: this.epoch, seq: item.seq });
    }
    return item.seq;
  }

  revise(seq: number, text: string): void {
    const item = this.items.find((each) => each.seq === seq);
    if (item === undefined) {
      throw new RemoteError({ code: 'NOT_FOUND', message: `没有 seq 是 ${seq} 的条目` });
    }
    item.text = text;
    for (const sink of this.itemSinks) {
      sink.refresh({ ...item });
    }
  }

  // 照条目流的规矩：游标接得上只补后面的，接不上回整份并写明原因
  readItems(cursor: Cursor | undefined): ItemsOpening {
    const position = { epoch: this.epoch, seq: this.head };
    // 开场数据要是取的那一刻的样子：交给 host 之后可能还会加条目
    const items = [...this.items];
    if (cursor === undefined) {
      return { mode: 'snapshot', data: { items }, position };
    }
    if (cursor.epoch !== this.epoch) {
      return { mode: 'snapshot', reason: 'epoch-changed', data: { items }, position };
    }
    if (cursor.seq > this.head) {
      return { mode: 'snapshot', reason: 'cursor-expired', data: { items }, position };
    }
    const newer = this.items.filter((item) => item.seq > cursor.seq);
    return { mode: 'changes', data: { items: newer }, position };
  }
}

type ExampleImplementation = ServiceImplementation<typeof exampleContract>;

function exampleMethods(state: ExampleState): ExampleImplementation['methods'] {
  return {
    echo: async ({ text }) => ({ text }),
    fail: async ({ how }) => {
      if (how === 'remote-error') {
        throw new RemoteError({
          code: 'CONFLICT',
          message: '示例冲突',
          details: { why: 'test' },
        });
      }
      if (how === 'throw') {
        throw new Error(SECRET_FAILURE_TEXT);
      }
      return { text: '' };
    },
    append: async ({ text }) => ({ seq: state.append(text) }),
    revise: async ({ seq, text }) => {
      state.revise(seq, text);
      return {};
    },
    restartItems: async () => {
      state.epoch = randomUUID();
      state.items = [];
      for (const sink of state.itemSinks) {
        sink.reset();
      }
      return { epoch: state.epoch };
    },
    wait: async ({ tag }, { signal }) => {
      const untrack = state.track(tag);
      return new Promise((_resolve, reject) => {
        signal.onCancel(() => {
          untrack();
          reject(new Error('等的时候被取消了'));
        });
      });
    },
    burst: async ({ count, size }) => {
      const padding = 'x'.repeat(size);
      for (let index = 0; index < count; index += 1) {
        state.ticks += 1;
        for (const sink of state.tickSinks) {
          sink.push({ count: state.ticks, padding });
        }
      }
      return { count: state.ticks };
    },
  };
}

function exampleTopics(ctx: Context, state: ExampleState): ExampleImplementation['topics'] {
  return {
    items: async ({ tag, appendWhileOpening = 0 }, { cursor }, sink) => {
      const untrack = state.track(tag);
      // 先订阅来源，再取开场：取开场期间加的条目会在开场里，也会经 sink 推来，host 负责去重
      state.itemSinks.add(sink);
      for (let index = 0; index < appendWhileOpening; index += 1) {
        state.append(`取开场之前 ${index}`);
      }
      const opening = state.readItems(cursor);
      if (appendWhileOpening > 0) {
        state.append('开场之后');
      }
      return {
        opening,
        dispose: () => {
          state.itemSinks.delete(sink);
          untrack();
          ctx.logger('example').info('条目流的订阅撤了');
        },
      };
    },
    ticks: async ({ tag }, _request, sink) => {
      const untrack = state.track(tag);
      state.tickSinks.add(sink);
      return {
        opening: { mode: 'snapshot', data: { count: state.ticks } },
        dispose: () => {
          state.tickSinks.delete(sink);
          untrack();
          ctx.logger('example').info('计数的订阅撤了');
        },
      };
    },
  };
}

/** 提供两个示例服务；`hangOnStop` 之后，停的时候永远停不完。 */
function apply(ctx: Context, kernel: KernelServiceTable): void {
  const state = new ExampleState();
  const example = kernel.provide(exampleContract, {
    methods: exampleMethods(state),
    topics: exampleTopics(ctx, state),
  });
  kernel.provide(exampleControlContract, {
    methods: {
      setStatus: async (status) => {
        example.setStatus(status);
        return {};
      },
      stats: async ({ tag }) => state.countsOf(tag),
      hangOnStop: async () => {
        state.isHangingOnStop = true;
        return {};
      },
      environment: async () => ({
        names: Object.keys(process.env).filter((variable) => variable.startsWith('OPENATELIER_')),
      }),
    },
    topics: {},
  });
  ctx.effect(
    () => () => {
      ctx.logger('example').info('示例插件停了');
      if (state.isHangingOnStop) {
        return new Promise<void>(() => undefined);
      }
      return undefined;
    },
    'example.stop',
  );
}

/** 测试入口交给 host 的示例服务，提供在内核的服务表上。 */
export const exampleServices = testOnlyServices({ name: 'example', inject: [], apply });
