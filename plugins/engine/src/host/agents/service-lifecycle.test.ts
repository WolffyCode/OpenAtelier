import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ProvidedService, ServiceStatus } from '@openatelier/sdk';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { EngineRuntimeState } from '../runtime/engine-runtime.ts';
import { fakeAgent, FakeEnginePort } from '../testing/fake-engine-port.ts';
import { ServiceLifecycle } from './service-lifecycle.ts';

function recordingService() {
  const statuses: ServiceStatus[] = [];
  const service: ProvidedService = {
    setStatus: (status) => statuses.push(status),
    dispose: async () => undefined,
  };
  return { service, statuses };
}

const state = (status: EngineRuntimeState['status']): EngineRuntimeState => ({
  status,
  restartAttempt: 0,
  restartDelayMs: 0,
  error: undefined,
});

let openatelierHome = '';

beforeAll(async () => {
  openatelierHome = await mkdtemp(join(tmpdir(), 'oa-service-lifecycle-'));
});

afterAll(async () => {
  await rm(openatelierHome, { recursive: true, force: true });
});

function setUp() {
  const { service, statuses } = recordingService();
  const ports: FakeEnginePort[] = [];
  const lifecycle = new ServiceLifecycle({
    services: [service],
    connect: () => {
      const port = new FakeEnginePort();
      port.addWorkspace('wks_1', '/tmp/project');
      port.putAgent(
        fakeAgent({ id: '0b9f3a52-6c1e-4f43-9d0a-3f6c2a1b7e90', workspaceId: 'wks_1' }),
      );
      ports.push(port);
      return port;
    },
    log: () => undefined,
    privateRoot: join(openatelierHome, 'private'),
    uploadsRoot: join(openatelierHome, 'uploads'),
  });
  return { lifecycle, statuses, ports };
}

describe('服务跟着引擎走', () => {
  test('一开始标启动中；引擎连上、会话建好以后才标可用', async () => {
    const { lifecycle, statuses } = setUp();
    expect(statuses).toEqual([{ available: false, reason: 'starting' }]);
    expect(lifecycle.current()).toBeUndefined();
    lifecycle.update(state('running'));
    await lifecycle.settled();
    expect(statuses.at(-1)).toEqual({ available: true });
    expect(lifecycle.current()?.agents.filter(() => true)).toHaveLength(1);
  });

  test('引擎崩了重启：扔掉旧会话标「崩了」；回来以后用新会话', async () => {
    const { lifecycle, statuses, ports } = setUp();
    lifecycle.update(state('running'));
    await lifecycle.settled();
    const first = lifecycle.current();
    lifecycle.update(state('restarting'));
    await lifecycle.settled();
    expect(lifecycle.current()).toBeUndefined();
    expect(statuses.at(-1)).toEqual({ available: false, reason: 'crashed' });
    lifecycle.update(state('running'));
    await lifecycle.settled();
    expect(lifecycle.current()).not.toBe(first);
    expect(ports).toHaveLength(2);
  });

  test('会话还没建好引擎又断了：迟到的会话直接关掉，不会标可用', async () => {
    const { lifecycle, statuses } = setUp();
    lifecycle.update(state('running'));
    lifecycle.update(state('failed'));
    await lifecycle.settled();
    expect(lifecycle.current()).toBeUndefined();
    expect(statuses.at(-1)).toEqual({ available: false, reason: 'crashed' });
  });

  test('插件停的时候关掉会话', async () => {
    const { lifecycle } = setUp();
    lifecycle.update(state('running'));
    await lifecycle.close();
    expect(lifecycle.current()).toBeUndefined();
  });

  test('会话建不起来（引擎回的东西不对）：记日志，服务标「崩了」', async () => {
    const statuses: ServiceStatus[] = [];
    const logs: string[] = [];
    const lifecycle = new ServiceLifecycle({
      services: [{ setStatus: (status) => statuses.push(status), dispose: async () => undefined }],
      connect: () => {
        throw new Error('连不上');
      },
      log: (message) => logs.push(message),
      privateRoot: join(openatelierHome, 'private'),
      uploadsRoot: join(openatelierHome, 'uploads'),
    });
    lifecycle.update(state('running'));
    await lifecycle.settled();
    expect(statuses.at(-1)).toEqual({ available: false, reason: 'crashed' });
    expect(logs).toHaveLength(1);
  });
});
