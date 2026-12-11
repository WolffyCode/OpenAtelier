import {
  defineRpc,
  defineService,
  defineTopic,
  hostIdSchema,
  RemoteError,
  z,
  type Cursor,
  type TopicSink,
} from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { createFakeService } from './fake-service.ts';

const HOST = hostIdSchema.parse('host-a');
const OTHER_HOST = hostIdSchema.parse('host-b');
const countSchema = z.object({ count: z.number().int().nonnegative() });

const counterContract = defineService('alice.demo/counter', {
  version: '1.0',
  methods: {
    add: defineRpc({
      input: z.object({ by: z.number().int().positive() }),
      output: countSchema,
      risk: 'safe',
      describe: '加几',
    }),
    wait: defineRpc({
      input: z.object({}),
      output: countSchema,
      risk: 'read',
      describe: '一直等到被取消',
    }),
  },
  topics: {
    count: defineTopic({
      args: z.object({}),
      snapshot: countSchema,
      event: countSchema,
      sequence: 'host',
      describe: '现在的数',
    }),
  },
});

type CountSink = TopicSink<typeof counterContract.topics.count>;

function fakeCounter(options: { readonly isBroken?: boolean } = {}) {
  let count = 0;
  const sinks = new Set<CountSink>();
  const service = createFakeService(
    counterContract,
    {
      methods: {
        add: async ({ by }) => {
          count += by;
          sinks.forEach((sink) => sink.push({ count }));
          return options.isBroken === true ? { count: -1 } : { count };
        },
        wait: async (_input, { signal }) =>
          new Promise((_resolve, reject) => {
            signal.onCancel(() => reject(new RemoteError({ code: 'CANCELED', message: '取消了' })));
          }),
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
    },
    { hostId: HOST },
  );
  return { ...service, subscriberCount: () => sinks.size };
}

function recordingListener() {
  const openings: number[] = [];
  const events: { count: number; cursor: Cursor }[] = [];
  return {
    openings,
    events,
    listener: {
      onOpening: ({ data }: { data: { count: number } }) => openings.push(data.count),
      onEvent: (event: { count: number }, cursor: Cursor) => events.push({ ...event, cursor }),
    },
  };
}

async function settle(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

describe('createFakeService', () => {
  test('方法照实现回，入参照契约校验', async () => {
    const { proxy } = fakeCounter();
    await expect(proxy.call('add', { hostId: HOST, by: 2 })).resolves.toEqual({ count: 2 });
    await expect(proxy.call('add', { hostId: HOST, by: 0 })).rejects.toMatchObject({
      code: 'INVALID_INPUT',
    });
  });

  test('实现回的出参不合契约：INTERNAL', async () => {
    const { proxy } = fakeCounter({ isBroken: true });
    await expect(proxy.call('add', { hostId: HOST, by: 1 })).rejects.toMatchObject({
      code: 'INTERNAL',
    });
  });

  test('别的 host、不可用时回 UNAVAILABLE；恢复以后照常', async () => {
    const service = fakeCounter();
    await expect(service.proxy.call('add', { hostId: OTHER_HOST, by: 1 })).rejects.toMatchObject({
      code: 'UNAVAILABLE',
    });
    service.setStatus({ state: 'starting' });
    await expect(service.proxy.call('add', { hostId: HOST, by: 1 })).rejects.toMatchObject({
      code: 'UNAVAILABLE',
    });
    service.setStatus({ state: 'online' });
    await expect(service.proxy.call('add', { hostId: HOST, by: 1 })).resolves.toEqual({ count: 1 });
  });

  test('调用方取消，实现拿到的信号也取消', async () => {
    const { proxy } = fakeCounter();
    const cancellation = { listeners: [] as (() => void)[], isCancelled: false };
    const signal = {
      get isCancelled() {
        return cancellation.isCancelled;
      },
      onCancel(listener: () => void) {
        cancellation.listeners.push(listener);
        return () => undefined;
      },
    };
    const waiting = proxy.call('wait', { hostId: HOST }, { signal });
    cancellation.isCancelled = true;
    cancellation.listeners.forEach((listener) => listener());
    await expect(waiting).rejects.toMatchObject({ code: 'CANCELED' });
  });

  test('订阅：先给开场，之后的增量按 host 的规矩编号；退订后撤掉实现那边的订阅', async () => {
    const service = fakeCounter();
    const recording = recordingListener();
    const handle = service.proxy.watch('count', { hostId: HOST }, recording.listener);
    await settle();
    await service.proxy.call('add', { hostId: HOST, by: 3 });

    expect(recording.openings).toEqual([0]);
    expect(recording.events).toEqual([{ count: 3, cursor: { epoch: 'fake-service', seq: 1 } }]);
    expect(handle.cursor()).toEqual({ epoch: 'fake-service', seq: 1 });
    handle.close();
    expect(service.subscriberCount()).toBe(0);
  });

  test('服务不可用时订阅先停着，恢复后重订、收到新的开场', async () => {
    const service = fakeCounter();
    const recording = recordingListener();
    service.proxy.watch('count', { hostId: HOST }, recording.listener);
    await settle();
    service.setStatus({ state: 'offline', reason: { 'zh-CN': '停了', en: 'Stopped' } });
    expect(service.subscriberCount()).toBe(0);

    service.setStatus({ state: 'online' });
    await settle();

    expect(recording.openings).toEqual([0, 0]);
    expect(service.subscriberCount()).toBe(1);
  });
});
