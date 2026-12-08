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
import { processesOfEngine } from '../src/host/runtime/engine-process.ts';
import type { EngineRuntime, EngineRuntimeState } from '../src/host/runtime/engine-runtime.ts';
import { isProcessAlive, listProcesses } from '../src/host/runtime/process-tree.ts';
import { engineHomeIn } from './support/engine-home-in.ts';
import {
  createConversation,
  startEngine,
  waitForTurnEnd,
  type EngineSession,
} from './support/engine-session.ts';
import { engineTree } from './support/processes.ts';

// 引擎写在自己数据目录里的日志，和它记「有客户端连上来了」那一行
const ENGINE_LOG_FILE = 'daemon.log';
const HELLO_MESSAGE = 'Client connected via hello';
const HOST_CLIENT_PREFIX = 'openatelier-host';
const helloLineSchema = z.object({ msg: z.string(), clientId: z.string(), resumed: z.boolean() });
const HELD_MARK = 'MARK_HELD_ACROSS_RECONNECT';
const HELD_REPLY = 'an answer that waits for the reconnect';
// 起引擎时也要在这么久里连上：冷启动两三秒，忙时会慢些，留足余地；又要比默认的 60 秒短得多，用例才跑得快
const STUCK_CONNECT_TIMEOUT_MS = 10_000;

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

/** 停住 daemon，让客户端的存活检查掐断连接（连着两个 5 秒的窗口收不到任何回音），等运行时进「重连中」。 */
async function cutConnectionByStopping(
  runtime: EngineRuntime,
  daemonPid: number,
  states: readonly EngineRuntimeState[],
): Promise<void> {
  process.kill(daemonPid, 'SIGSTOP');
  runtime.client.ensureConnected({ verify: true });
  await waitForStatus(states, 'reconnecting');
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
  test('daemon 还活着、连接被掐断：连回同一个 daemon；断开时正在跑的回合接着跑完，条目不重复不缺', async () => {
    const { runtime } = session;
    const daemonPid = await daemonPidOf(runtime.supervisorPid ?? 0);
    const { workspace } = await runtime.client.openProject(environment.projectDirectory);
    const held = environment.fakeModel.script({
      whenUserSays: HELD_MARK,
      reply: { kind: 'text', text: HELD_REPLY },
      isHeld: true,
    });
    const agentId = await createConversation(runtime.client, {
      workspaceId: workspace?.id ?? '',
      cwd: environment.projectDirectory,
      provider: 'claude',
      prompt: `long turn ${HELD_MARK}`,
    });
    await held.taken;
    const states = recordStates(runtime);

    try {
      await cutConnectionByStopping(runtime, daemonPid, states);
    } finally {
      process.kill(daemonPid, 'SIGCONT');
    }
    await waitForStatus(states, 'running');
    held.release();
    await waitForTurnEnd(runtime.client, agentId);

    expect(states.map((state) => state.status)).toEqual(['reconnecting', 'running']);
    expect(await daemonPidOf(runtime.supervisorPid ?? 0)).toBe(daemonPid);
    const page = await runtime.client.fetchAgentTimeline(agentId, {
      direction: 'tail',
      limit: 200,
    });
    const items = page.entries.map((entry) => entry.item);
    const userTexts = items.flatMap((item) => (item.type === 'user_message' ? [item.text] : []));
    const replyTexts = items.flatMap((item) =>
      item.type === 'assistant_message' ? [item.text] : [],
    );
    expect(userTexts).toHaveLength(1);
    expect(userTexts[0]).toContain(HELD_MARK);
    expect(replyTexts.join('')).toBe(HELD_REPLY);
    // 旧会话还在等接回：连回来的是一个新标识、开的新会话，没有接回旧的
    const hellos = await hostHellos();
    expect(hellos.length).toBeGreaterThanOrEqual(2);
    expect(hellos.filter((hello) => hello.resumed)).toEqual([]);
    expect(new Set(hellos.map((hello) => hello.clientId)).size).toBe(hellos.length);
  });

  test('daemon 卡住、一直连不上：到了连接时限当崩了重起，supervisor 换一个，旧进程树（含停住的 daemon）都清掉', async () => {
    const other = await createIsolatedEnvironment();
    const stuck = await startEngine(other, { connectTimeoutMs: STUCK_CONNECT_TIMEOUT_MS });
    try {
      const { runtime } = stuck;
      const supervisorPid = runtime.supervisorPid ?? 0;
      const daemonPid = await daemonPidOf(supervisorPid);
      const oldTree = [supervisorPid, ...(await engineTree(supervisorPid)).map(({ pid }) => pid)];
      const states = recordStates(runtime);

      await cutConnectionByStopping(runtime, daemonPid, states);
      await waitForStatus(states, 'running');

      // 只严格比前两项：重起以后的冷启动也受这个时限管，机器忙、超过时限时会多一轮「重启中→启动中」，最后起好就行
      const statuses = states.map((state) => state.status);
      expect(statuses.slice(0, 2)).toEqual(['reconnecting', 'restarting']);
      expect(states[1]?.error).toContain('没连上');
      expect(statuses.at(-1)).toBe('running');
      expect(runtime.supervisorPid).not.toBe(supervisorPid);
      expect(oldTree.filter(isProcessAlive)).toEqual([]);
    } finally {
      await stuck.runtime.stop();
      await other.dispose();
    }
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
    // 重连期间 supervisor 起的新 daemon 不在上面那棵树里：按引擎数据目录再认一遍，照起引擎前清遗留的规矩
    expect(await processesOfEngine(engineHomeIn(environment.openatelierHome))).toEqual([]);
  });
});
