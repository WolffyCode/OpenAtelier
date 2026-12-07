import {
  hostIdSchema,
  type HostConnectionInfo,
  type HostConnections,
  type TopicSink,
} from '@openatelier/sdk';
import { createFakeService, createTestModel } from '@openatelier/testkit';
import { expect, test, vi } from 'vitest';
import { counterContract } from '../../shared/index.ts';
import { counterModel } from './counter.ts';

const hostId = hostIdSchema.parse('test-host');

function testHosts() {
  let sink: TopicSink<typeof counterContract.topics.count> | undefined;
  let count = 0;
  const service = createFakeService(
    counterContract,
    {
      methods: {
        increment: async () => {
          count += 1;
          sink?.push({ count });
          return { count };
        },
      },
      topics: {
        count: async (_args, _request, nextSink) => {
          sink = nextSink;
          return {
            opening: { mode: 'snapshot', data: { count } },
            dispose: () => {
              sink = undefined;
            },
          };
        },
      },
    },
    { hostId },
  );
  const listeners = new Set<() => void>();
  let info: HostConnectionInfo = {
    address: 'ws://test-host/ws',
    hostId,
    state: 'online',
    isLocal: true,
    nextRetryAt: null,
    hostEpoch: 'test-epoch',
    hostVersion: '0.0.0-alpha',
    services: {},
    rejection: null,
    plugins: null,
    pluginApi: null,
    safeMode: null,
  };
  const hosts: HostConnections = {
    add: () => async () => undefined,
    get: () => info,
    byAddress: () => info,
    local: () => info,
    whenOnline: async () => hostId,
    list: () => [info],
    retryNow: () => undefined,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    proxy: vi.fn<HostConnections['proxy']>().mockReturnValue(service.proxy),
  };
  return {
    hosts,
    service,
    listeners,
    setInfo: (patch: Partial<HostConnectionInfo>) => {
      info = { ...info, ...patch };
      listeners.forEach((listener) => listener());
    },
    hasSink: () => sink !== undefined,
  };
}

test('模型读开场和增量，命令调指定 host；销毁释放两种订阅', async () => {
  const environment = testHosts();
  const model = await createTestModel(counterModel, { hostId }, { hosts: environment.hosts });
  await vi.waitFor(() => expect(model.getState().count).toBe(0));
  await model.dispatch('increment', {});
  expect(model.getState()).toMatchObject({
    count: 1,
    link: 'unknown',
    isOnline: true,
    hasFailure: false,
  });
  await model.dispose();
  expect(environment.hasSink()).toBe(false);
  expect(environment.listeners.size).toBe(0);
});

test('模型跟随指定 host 状态，调用失败可见，服务恢复后开场更新计数', async () => {
  const environment = testHosts();
  const model = await createTestModel(counterModel, { hostId }, { hosts: environment.hosts });
  environment.setInfo({ plugins: [] });
  expect(model.getState()).toMatchObject({ link: 'not-installed', count: null });
  environment.setInfo({ state: 'offline' });
  expect(model.getState().isOnline).toBe(false);
  environment.service.setStatus({ available: false });
  await model.dispatch('increment', {});
  expect(model.getState().hasFailure).toBe(true);
  environment.setInfo({ state: 'online', plugins: null });
  environment.service.setStatus({ available: true });
  await vi.waitFor(() => expect(model.getState().hasFailure).toBe(false));
  await model.dispose();
});
