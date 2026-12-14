import {
  hostIdSchema,
  RemoteError,
  type HostConnectionState,
  type HostConnectionInfo,
  type HostConnections,
  type TopicSink,
} from '@openatelier/sdk';
import {
  createFakeService,
  createRecordingClipboard,
  createTestModel,
  testRegistryEntryOf,
} from '@openatelier/testkit';
import { expect, test, vi } from 'vitest';
import { counterContract } from '../../shared/index.ts';
import { counterModel } from './counter.ts';

const hostId = hostIdSchema.parse('test-host');
/** 这台 host 的注册表里登记着示例后台（后台部分在它那里）。 */
const REGISTERED = [
  testRegistryEntryOf({ id: 'alice.demo-backend', inject: [], apply: () => undefined }),
];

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
    dataDirectory: null,
    hostName: null,
    services: {},
    rejection: null,
    plugins: REGISTERED,
    pluginApi: null,
    safeMode: null,
    uiGroup: null,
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
    setCount: (next: number) => {
      count = next;
    },
    notifyOtherHost: () => listeners.forEach((listener) => listener()),
  };
}

test('模型读开场和增量，命令调指定 host；销毁释放两种订阅', async () => {
  const environment = testHosts();
  const model = await createTestModel(counterModel, { hostId }, { hosts: environment.hosts });
  await vi.waitFor(() => expect(model.getState().count).toBe(0));
  await model.dispatch('increment', {});
  expect(model.getState()).toMatchObject({
    count: 1,
    isRegistered: true,
    connectionState: 'online',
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
  expect(model.getState()).toMatchObject({ isRegistered: false, count: null });
  environment.setInfo({ state: 'offline' });
  expect(model.getState().connectionState).toBe('offline');
  environment.service.setStatus({ state: 'unavailable', reason: '关掉了' });
  await model.dispatch('increment', {});
  expect(model.getState().hasFailure).toBe(true);
  environment.setCount(7);
  environment.setInfo({ state: 'online', plugins: REGISTERED });
  environment.service.setStatus({ state: 'online' });
  await vi.waitFor(() => expect(model.getState().count).toBe(7));
  expect(model.getState().hasFailure).toBe(false);
  await model.dispose();
});

test('话题失败后，别的 host 通知不能清掉提示；本卡连接变化才清掉', async () => {
  const environment = testHosts();
  const watch = vi.spyOn(environment.service.proxy, 'watch');
  const model = await createTestModel(counterModel, { hostId }, { hosts: environment.hosts });
  await vi.waitFor(() => expect(model.getState().count).toBe(0));
  watch.mock.calls[0]?.[2].onClosed?.(
    new RemoteError({ code: 'NOT_FOUND', message: '话题不存在' }),
  );
  expect(model.getState().hasFailure).toBe(true);
  environment.notifyOtherHost();
  expect(model.getState().hasFailure).toBe(true);
  environment.setInfo({ state: 'offline' });
  expect(model.getState().hasFailure).toBe(false);
  await model.dispose();
});

test('编程错误向上传递，不变成后台不可用提示', async () => {
  const environment = testHosts();
  const model = await createTestModel(counterModel, { hostId }, { hosts: environment.hosts });
  await vi.waitFor(() => expect(model.getState().count).toBe(0));
  const failure = new TypeError('调用代理写错');
  vi.spyOn(environment.service.proxy, 'call').mockRejectedValueOnce(failure);
  await expect(model.dispatch('increment', {})).rejects.toBe(failure);
  expect(model.getState().hasFailure).toBe(false);
  await model.dispose();
});

const otherPlugin = testRegistryEntryOf({ id: 'alice.other', inject: [], apply: () => undefined });

// 注册表还没到（null）、里面没有它、只有别的插件，都不能加一
test.each([
  { plugins: REGISTERED, canIncrement: true },
  { plugins: null, canIncrement: false },
  { plugins: [], canIncrement: false },
  { plugins: [otherPlugin], canIncrement: false },
])('模型给出按钮可用性：$canIncrement', async ({ plugins, canIncrement }) => {
  const environment = testHosts();
  environment.setInfo({ plugins });
  const model = await createTestModel(counterModel, { hostId }, { hosts: environment.hosts });
  expect(model.getState().canIncrement).toBe(canIncrement);
  await model.dispose();
});

test.each<HostConnectionState>(['connecting', 'offline', 'rejected'])(
  '连接 %s 时禁止加一，并保留具体连接状态供视图画文案',
  async (state) => {
    const environment = testHosts();
    const model = await createTestModel(counterModel, { hostId }, { hosts: environment.hosts });
    environment.setInfo({ state });
    expect(model.getState()).toMatchObject({ connectionState: state, canIncrement: false });
    await model.dispose();
  },
);

async function clipboardCounter(count = 0) {
  const environment = testHosts();
  environment.setCount(count);
  const recording = createRecordingClipboard();
  const model = await createTestModel(
    counterModel,
    { hostId },
    { hosts: environment.hosts, clipboard: recording.clipboard },
  );
  return { environment, recording, model };
}

test('拷贝计数经模型写入当前显示值，不调后台加一', async () => {
  const { recording, model } = await clipboardCounter(42);
  try {
    await vi.waitFor(() => expect(model.getState().count).toBe(42));
    await model.dispatch('copyCount', {});
    expect(recording.writes).toEqual(['42']);
    expect(model.getState()).toMatchObject({ count: 42, copyFailure: null });
  } finally {
    await model.dispose();
  }
});

test.each(['UNAVAILABLE', 'PERMISSION_DENIED', 'INTERNAL'] as const)(
  '拷贝失败 %s 显示原因，再点成功后清掉',
  async (code) => {
    const { recording, model } = await clipboardCounter();
    try {
      await vi.waitFor(() => expect(model.getState().count).toBe(0));
      recording.failNext(code);
      await model.dispatch('copyCount', {});
      expect(model.getState().copyFailure).toBe(code);
      await model.dispatch('copyCount', {});
      expect(model.getState().copyFailure).toBeNull();
      expect(recording.writes).toEqual(['0', '0']);
    } finally {
      await model.dispose();
    }
  },
);

test('没有计数时不写剪贴板', async () => {
  const { environment, recording, model } = await clipboardCounter();
  try {
    await vi.waitFor(() => expect(model.getState().count).toBe(0));
    environment.setInfo({ state: 'offline' });
    await model.dispatch('copyCount', {});
    expect(recording.writes).toEqual([]);
  } finally {
    await model.dispose();
  }
});

test('剪贴板的编程错误向上传递，不变成平台失败状态', async () => {
  const { recording, model } = await clipboardCounter();
  const failure = new Error('调用写错');
  vi.spyOn(recording.clipboard, 'writeText').mockRejectedValueOnce(failure);
  try {
    await vi.waitFor(() => expect(model.getState().count).toBe(0));
    await expect(model.dispatch('copyCount', {})).rejects.toBe(failure);
    expect(model.getState().copyFailure).toBeNull();
  } finally {
    await model.dispose();
  }
});
