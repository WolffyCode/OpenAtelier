import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ProvidedService, ServiceStatus } from '@openatelier/sdk';
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import type { EngineRuntimeState } from '../runtime/engine-runtime.ts';
import { fakeAgent, FakeEnginePort } from '../testing/fake-engine-port.ts';
import { RECONNECT_QUIET_MS, ServiceLifecycle } from './service-lifecycle.ts';
import { UNREAD_MARKS_FILE, UnreadMarks } from './unread-marks.ts';

const AVAILABLE: ServiceStatus = { available: true };
const CRASHED: ServiceStatus = { available: false, reason: 'crashed' };
const DISABLED: ServiceStatus = { available: false, reason: 'disabled' };
const NOT_READY = { code: 'UNAVAILABLE' };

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
    unreadMarks: UnreadMarks.load(join(openatelierHome, UNREAD_MARKS_FILE), () => undefined),
  });
  return { lifecycle, statuses, ports };
}

describe('服务跟着引擎走', () => {
  test('一开始标启动中；引擎连上、会话建好以后才标可用', async () => {
    const { lifecycle, statuses } = setUp();
    expect(statuses).toEqual([{ available: false, reason: 'starting' }]);
    await expect(lifecycle.session()).rejects.toMatchObject(NOT_READY);
    lifecycle.update(state('running'));
    await lifecycle.settled();
    expect(statuses.at(-1)).toEqual(AVAILABLE);
    expect((await lifecycle.session()).agents.filter(() => true)).toHaveLength(1);
  });

  test('引擎崩了重启：扔掉旧会话标「崩了」；回来以后用新会话', async () => {
    const { lifecycle, statuses, ports } = setUp();
    lifecycle.update(state('running'));
    await lifecycle.settled();
    const first = await lifecycle.session();
    lifecycle.update(state('restarting'));
    await lifecycle.settled();
    await expect(lifecycle.session()).rejects.toMatchObject(NOT_READY);
    expect(statuses.at(-1)).toEqual(CRASHED);
    lifecycle.update(state('running'));
    await lifecycle.settled();
    expect(await lifecycle.session()).not.toBe(first);
    expect(ports).toHaveLength(2);
  });

  test('会话还没建好引擎又断了：迟到的会话直接关掉，不会标可用', async () => {
    const { lifecycle, statuses } = setUp();
    lifecycle.update(state('running'));
    lifecycle.update(state('failed'));
    await lifecycle.settled();
    await expect(lifecycle.session()).rejects.toMatchObject(NOT_READY);
    expect(statuses.at(-1)).toEqual(CRASHED);
  });

  test('插件停的时候关掉会话', async () => {
    const { lifecycle } = setUp();
    lifecycle.update(state('running'));
    await lifecycle.close();
    await expect(lifecycle.session()).rejects.toMatchObject(NOT_READY);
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
      unreadMarks: UnreadMarks.load(join(openatelierHome, UNREAD_MARKS_FILE), () => undefined),
    });
    lifecycle.update(state('running'));
    await lifecycle.settled();
    expect(statuses.at(-1)).toEqual(CRASHED);
    expect(logs).toHaveLength(1);
  });
});

/** 换成假时钟、引擎已经连上的生命周期；`statusesBefore` 是到那时报过几次状态。 */
async function runningLifecycle() {
  vi.useFakeTimers();
  const setup = setUp();
  setup.lifecycle.update(state('running'));
  await setup.lifecycle.settled();
  return { ...setup, statusesBefore: setup.statuses.length };
}

describe('跟引擎的连接断了、在重连', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  test('几秒内连回来：一直报可用，期间的调用等着拿新会话；连回来时挨着报一次不可用、一次可用，客户端好重订', async () => {
    const { lifecycle, statuses, statusesBefore } = await runningLifecycle();
    const first = await lifecycle.session();

    lifecycle.update(state('reconnecting'));
    await lifecycle.settled();
    const waiting = lifecycle.session();
    await vi.advanceTimersByTimeAsync(RECONNECT_QUIET_MS - 1);
    expect(statuses.slice(statusesBefore)).toEqual([]);
    lifecycle.update(state('running'));
    await lifecycle.settled();

    const second = await waiting;
    expect(second).not.toBe(first);
    expect(await lifecycle.session()).toBe(second);
    expect(statuses.slice(statusesBefore)).toEqual([CRASHED, AVAILABLE]);
  });

  test('几秒还没连回来：报「崩了」，等着的调用回 UNAVAILABLE；之后连回来报可用', async () => {
    const { lifecycle, statuses, statusesBefore } = await runningLifecycle();

    lifecycle.update(state('reconnecting'));
    await lifecycle.settled();
    // 先接住：它在推时钟的时候就会被拒
    const waiting = lifecycle.session().catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(RECONNECT_QUIET_MS);
    expect(await waiting).toMatchObject(NOT_READY);
    expect(statuses.slice(statusesBefore)).toEqual([CRASHED]);
    await expect(lifecycle.session()).rejects.toMatchObject(NOT_READY);

    lifecycle.update(state('running'));
    await lifecycle.settled();
    expect(statuses.slice(statusesBefore)).toEqual([CRASHED, AVAILABLE]);
  });

  // 「连上」那一次还在建会话时又断了：它过期作废，第二次断开要沿用第一次的静默期，不能另开一个把前面的丢下
  test('连着断两次、中间没等处理完：沿用第一次的静默期，等着的调用拿到最后的新会话，过后不多报「崩了」', async () => {
    const { lifecycle, statuses, statusesBefore } = await runningLifecycle();
    lifecycle.update(state('reconnecting'));
    await lifecycle.settled();
    const waiting = lifecycle.session();

    lifecycle.update(state('running'));
    lifecycle.update(state('reconnecting'));
    lifecycle.update(state('running'));
    await lifecycle.settled();

    expect(await waiting).toBe(await lifecycle.session());
    await vi.advanceTimersByTimeAsync(RECONNECT_QUIET_MS);
    expect(statuses.slice(statusesBefore)).toEqual([CRASHED, AVAILABLE]);
  });

  test('重连中引擎被停：马上报「被关掉」，等着的调用回 UNAVAILABLE', async () => {
    const { lifecycle, statuses, statusesBefore } = await runningLifecycle();

    lifecycle.update(state('reconnecting'));
    await lifecycle.settled();
    const waiting = lifecycle.session().catch((error: unknown) => error);
    lifecycle.update(state('stopping'));
    await lifecycle.settled();

    expect(await waiting).toMatchObject(NOT_READY);
    expect(statuses.slice(statusesBefore)).toEqual([DISABLED]);
    await vi.advanceTimersByTimeAsync(RECONNECT_QUIET_MS);
    expect(statuses.slice(statusesBefore)).toHaveLength(1);
  });
});
