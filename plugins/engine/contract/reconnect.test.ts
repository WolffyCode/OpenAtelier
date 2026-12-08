/**
 * 不稳定点「连接断了重连」：引擎那一侧关掉 host 的连接、引擎进程还活着时，运行时自己连回去。依赖引擎的几样行为：
 * daemon 崩了 supervisor 自己重起它、supervisor 不退出；客户端存活检查收不到回音会掐断连接；断开的会话引擎留着等接回，
 * 换一个客户端标识连上来照样接。这一组挂了，先看 README 关注清单里同名的那一组。
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from '@openatelier/sdk';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import {
  createIsolatedEnvironment,
  waitUntil,
  type IsolatedEnvironment,
} from '@openatelier/testkit/node';
import type { EngineRuntime, EngineRuntimeState } from '../src/host/runtime/engine-runtime.ts';
import { isProcessAlive, listProcesses } from '../src/host/runtime/process-tree.ts';
import { engineHomeIn } from './support/engine-home-in.ts';
import { startEngine, type EngineSession } from './support/engine-session.ts';
import { engineTree } from './support/processes.ts';

// 引擎写在自己数据目录里的日志，和它记「有客户端连上来了」那一行
const ENGINE_LOG_FILE = 'daemon.log';
const HELLO_MESSAGE = 'Client connected via hello';
const HOST_CLIENT_PREFIX = 'openatelier-host';
const helloLineSchema = z.object({ msg: z.string(), clientId: z.string(), resumed: z.boolean() });

let environment: IsolatedEnvironment;
let session: EngineSession;

beforeAll(async () => {
  environment = await createIsolatedEnvironment();
  session = await startEngine(environment);
});

afterAll(async () => {
  await session?.runtime.stop();
  await environment?.dispose();
});

/** supervisor 下面的 daemon（supervisor 只起这一个子进程）。 */
async function daemonPidOf(supervisorPid: number): Promise<number> {
  const children = (await listProcesses()).filter((entry) => entry.parentPid === supervisorPid);
  expect(children).toHaveLength(1);
  return children[0]?.pid ?? 0;
}

/** 从现在起运行时的每次状态变化。 */
function recordStates(runtime: EngineRuntime): EngineRuntimeState[] {
  const states: EngineRuntimeState[] = [];
  runtime.subscribe((state) => states.push(state));
  return states;
}

async function waitForStatus(
  states: readonly EngineRuntimeState[],
  status: EngineRuntimeState['status'],
): Promise<void> {
  await waitUntil(
    async () => (states.some((state) => state.status === status) ? true : undefined),
    `运行时进 ${status}`,
  );
}

/** 引擎日志里 host 每一次连上来的记录：用的客户端标识、是不是接回了旧会话。 */
async function hostHellos(): Promise<z.output<typeof helloLineSchema>[]> {
  const logPath = join(engineHomeIn(environment.openatelierHome), ENGINE_LOG_FILE);
  const lines = (await readFile(logPath, 'utf8')).split('\n');
  return lines
    .filter((line) => line.includes(HELLO_MESSAGE))
    .map((line) => helloLineSchema.parse(JSON.parse(line)))
    .filter(
      (hello) => hello.msg === HELLO_MESSAGE && hello.clientId.startsWith(HOST_CLIENT_PREFIX),
    );
}

async function expectEngineUsable(runtime: EngineRuntime): Promise<void> {
  const { workspace } = await runtime.client.openProject(environment.projectDirectory);
  expect(workspace).toBeDefined();
}

describe('连接断了重连', () => {
  test('daemon 崩了、supervisor 自己把它重起：运行时进「重连中」，连上新的 daemon 回到 running，supervisor 不换', async () => {
    const { runtime } = session;
    const supervisorPid = runtime.supervisorPid ?? 0;
    const daemonPid = await daemonPidOf(supervisorPid);
    const oldClient = runtime.client;
    const states = recordStates(runtime);

    process.kill(daemonPid, 'SIGKILL');
    await waitForStatus(states, 'running');

    expect(states.map((state) => state.status)).toEqual(['reconnecting', 'running']);
    expect(states[0]?.error).toContain('连接断了');
    expect(runtime.supervisorPid).toBe(supervisorPid);
    expect(await daemonPidOf(supervisorPid)).not.toBe(daemonPid);
    expect(runtime.client).not.toBe(oldClient);
    await expectEngineUsable(runtime);
  });

  // 12-08 那次是引擎那一侧心跳租约到期关的连接；这里让 daemon 停住、客户端自己的存活检查掐断它，引擎那边留下的
  // 是同一种状态：daemon 还是那个，旧会话没人接、在等重连
  test('daemon 还活着、连接被掐断：连回同一个 daemon，调用照常', async () => {
    const { runtime } = session;
    const daemonPid = await daemonPidOf(runtime.supervisorPid ?? 0);
    const states = recordStates(runtime);

    process.kill(daemonPid, 'SIGSTOP');
    try {
      // 存活检查连着两个 5 秒的窗口收不到任何回音就掐断
      runtime.client.ensureConnected({ verify: true });
      await waitForStatus(states, 'reconnecting');
    } finally {
      process.kill(daemonPid, 'SIGCONT');
    }
    await waitForStatus(states, 'running');

    expect(states.map((state) => state.status)).toEqual(['reconnecting', 'running']);
    expect(await daemonPidOf(runtime.supervisorPid ?? 0)).toBe(daemonPid);
    await expectEngineUsable(runtime);
    // 旧会话还在等接回：连回来的是一个新标识、开的新会话，没有接回旧的
    const hellos = await hostHellos();
    expect(hellos.length).toBeGreaterThanOrEqual(2);
    expect(hellos.filter((hello) => hello.resumed)).toEqual([]);
    expect(new Set(hellos.map((hello) => hello.clientId)).size).toBe(hellos.length);
  });

  test('重连中停引擎：照常停干净，停完不再连', async () => {
    const { runtime } = session;
    const supervisorPid = runtime.supervisorPid ?? 0;
    const tree = (await engineTree(supervisorPid)).map((entry) => entry.pid);
    const states = recordStates(runtime);

    process.kill(await daemonPidOf(supervisorPid), 'SIGKILL');
    await waitForStatus(states, 'reconnecting');
    await runtime.stop();

    expect(states.map((state) => state.status)).toEqual(['reconnecting', 'stopping', 'stopped']);
    expect([supervisorPid, ...tree].filter(isProcessAlive)).toEqual([]);
  });
});
