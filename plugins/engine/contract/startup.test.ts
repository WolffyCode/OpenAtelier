/**
 * 不稳定点「启动入口」「握手版本」：包里的启动脚本、数据目录的环境变量名、supervisor 的进程结构和信号处理，
 * 以及握手消息里的版本。这两组挂了，先看 README 关注清单里同名的那两组。
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { engineConfigPathOf, engineOutputLogPathOf } from '../src/host/config/engine-home.ts';
import { engineSocketPathOf } from '../src/host/config/listen-address.ts';
import { engineHomeIn } from './support/engine-home-in.ts';
import { locateEnginePackage } from '../src/host/runtime/engine-package.ts';
import {
  EngineRuntime,
  EngineVersionMismatchError,
  type EngineRuntimeState,
} from '../src/host/runtime/engine-runtime.ts';
import { ENGINE_HOME_VARIABLE } from '../src/host/runtime/engine-environment.ts';
import {
  isProcessAlive,
  listProcesses,
  processesWithEnvironment,
} from '../src/host/runtime/process-tree.ts';
import {
  createConversation,
  startEngine,
  waitForTurnEnd,
  type EngineSession,
} from './support/engine-session.ts';
import {
  createIsolatedEnvironment,
  waitUntil,
  type IsolatedEnvironment,
} from '@openatelier/testkit/node';
import { recordMetric } from './support/metrics.ts';
import { cliProcesses, engineTree, engineTreeMemoryMegabytes } from './support/processes.ts';

let environment: IsolatedEnvironment;
let session: EngineSession;

// 从用户自己那个引擎的终端里起 host 时会带进来的变量：不删掉的话，监听地址、密码、数据目录都会被它们盖掉
const INHERITED_ENGINE_HOME = '/nonexistent/inherited-engine-home';
const INHERITED_VARIABLES = {
  PASEO_HOME: INHERITED_ENGINE_HOME,
  PASEO_LISTEN: '127.0.0.1:1',
  PASEO_PASSWORD: 'inherited-password',
  PASEO_AGENT_ID: 'inherited-agent',
  OPENATELIER_HOME: '/nonexistent/openatelier',
};

beforeAll(async () => {
  environment = await createIsolatedEnvironment(INHERITED_VARIABLES);
  session = await startEngine(environment);
});

afterAll(async () => {
  await session?.runtime.stop();
  await environment?.dispose();
});

function readListenSetting(openatelierHome: string): string {
  const config: { daemon: { listen: string } } = JSON.parse(
    readFileSync(engineConfigPathOf(engineHomeIn(openatelierHome)), 'utf8'),
  );
  return config.daemon.listen;
}

describe('启动入口', () => {
  test('找得到包里的启动脚本，supervisor 起在自己的进程组里，数据、socket、输出都在 $OPENATELIER_HOME/engine/', async () => {
    const enginePackage = locateEnginePackage();
    const supervisorPid = session.runtime.supervisorPid ?? 0;
    const supervisor = (await listProcesses()).find((entry) => entry.pid === supervisorPid);
    const engineHome = engineHomeIn(environment.openatelierHome);

    expect(existsSync(enginePackage.supervisorEntrypoint)).toBe(true);
    expect(supervisor?.groupId).toBe(supervisorPid);
    expect(existsSync(engineSocketPathOf(engineHome))).toBe(true);
    expect(existsSync(engineOutputLogPathOf(engineHome))).toBe(true);
  });

  test('继承来的引擎变量被删掉：带着别的监听地址、密码、数据目录也照样起在自己的 socket 上', async () => {
    const engineHome = engineHomeIn(environment.openatelierHome);

    expect(readListenSetting(environment.openatelierHome)).toBe(engineSocketPathOf(engineHome));
    expect(session.runtime.state.status).toBe('running');
    expect(existsSync(INHERITED_ENGINE_HOME)).toBe(false);
    expect(await session.client.getDaemonConfig()).toBeDefined();
  });

  test('冷启动耗时和空闲内存记进输出', async () => {
    const supervisorPid = session.runtime.supervisorPid ?? 0;
    await waitUntil(async () => {
      const snapshot = await session.client.getProvidersSnapshot({});
      const statuses = snapshot.entries
        .filter((entry) => entry.provider === 'claude' || entry.provider === 'codex')
        .map((entry) => entry.status);
      return statuses.length === 2 && !statuses.includes('loading') ? statuses : undefined;
    }, 'claude、codex 两个提供方加载完');
    const idleMemoryMb = await engineTreeMemoryMegabytes(supervisorPid);
    const processCount = (await engineTree(supervisorPid)).length + 1;
    await recordMetric('冷启动和空闲内存', {
      coldStartMs: session.coldStartMs,
      idleMemoryMb,
      processCount,
    });

    expect(session.coldStartMs).toBeGreaterThan(0);
    expect(idleMemoryMb).toBeGreaterThan(0);
  });

  test('引擎崩了按退避重启：1 秒后重起、接回，旧的进程树（含 codex 换了进程组的子进程）清干净', async () => {
    const { workspace } = await session.client.openProject(environment.projectDirectory);
    const codexConversation = await createConversation(session.client, {
      workspaceId: workspace?.id ?? '',
      cwd: environment.projectDirectory,
      provider: 'codex',
      prompt: 'before the crash',
    });
    await waitForTurnEnd(session.client, codexConversation);
    const oldSupervisorPid = session.runtime.supervisorPid ?? 0;
    const oldTree = (await engineTree(oldSupervisorPid)).map((entry) => entry.pid);
    const states: EngineRuntimeState[] = [];
    const unsubscribe = session.runtime.subscribe((state) => states.push(state));

    process.kill(oldSupervisorPid, 'SIGKILL');
    await waitUntil(
      async () => (states.at(-1)?.status === 'running' ? true : undefined),
      '引擎重启后接回',
    );
    unsubscribe();
    session = { ...session, client: session.runtime.client };

    // supervisor 一死，daemon 跟着收尾、关掉连接：连接断了要是先于进程退出被看到，第一项会多一个「重连中」；
    // 只容许这一个，后面照原样逐项比
    const isConnectionLossSeenFirst = states[0]?.status === 'reconnecting';
    const afterCrash = isConnectionLossSeenFirst ? states.slice(1) : states;
    expect(oldTree.length).toBeGreaterThan(1);
    expect(afterCrash.map((state) => state.status)).toEqual(['restarting', 'starting', 'running']);
    expect(afterCrash[0]).toMatchObject({ restartAttempt: 1, restartDelayMs: 1_000 });
    expect(afterCrash[0]?.error).toContain('意外退出');
    expect(session.runtime.supervisorPid).not.toBe(oldSupervisorPid);
    expect([oldSupervisorPid, ...oldTree].filter(isProcessAlive)).toEqual([]);
    expect(
      (await session.client.openProject(environment.projectDirectory)).workspace,
    ).toBeDefined();
  });

  test('数据目录太深、socket 路径放不下时，退回本机回环地址上的端口，引擎照样起得来', async () => {
    const other = await createIsolatedEnvironment();
    const deepHome = join(other.root, 'deep-directory-name/'.repeat(4), 'oa');
    const deep = await startEngine(other, { engineHome: engineHomeIn(deepHome) });
    try {
      expect(readListenSetting(deepHome)).toMatch(/^127\.0\.0\.1:\d+$/);
      expect(deep.client.getLastServerInfoMessage()?.version).toBe(locateEnginePackage().version);
    } finally {
      await deep.runtime.stop();
      await other.dispose();
    }
  });

  test('停引擎：SIGTERM 之后 supervisor、daemon、claude、codex 和它们的子进程（含孙进程）全都退出', async () => {
    const { workspace } = await session.client.openProject(environment.projectDirectory);
    const workspaceId = workspace?.id ?? '';
    for (const provider of ['claude', 'codex'] as const) {
      const agentId = await createConversation(session.client, {
        workspaceId,
        cwd: environment.projectDirectory,
        provider,
        prompt: `hello from ${provider}`,
      });
      await waitForTurnEnd(session.client, agentId);
    }
    const supervisorPid = session.runtime.supervisorPid ?? 0;
    const tree = await engineTree(supervisorPid);
    const clis = await cliProcesses(supervisorPid);
    const stoppedAt = performance.now();

    await session.runtime.stop();
    await recordMetric('停引擎', {
      stopMs: Math.round(performance.now() - stoppedAt),
      treeSize: tree.length + 1,
      cliCount: clis.length,
    });

    expect(clis.length).toBeGreaterThanOrEqual(2);
    expect([supervisorPid, ...tree.map((entry) => entry.pid)].filter(isProcessAlive)).toEqual([]);
    expect(session.runtime.state.status).toBe('stopped');
  });
});

describe('握手版本', () => {
  test('引擎握手报的版本就是装好的服务端包自己的版本', async () => {
    session = await startEngine(environment);

    expect(session.client.getLastServerInfoMessage()?.version).toBe(locateEnginePackage().version);
  });

  test('版本对不上就不接：start() 抛 EngineVersionMismatchError，状态 failed，起的进程都清掉，不再重启', async () => {
    const other = await createIsolatedEnvironment();
    const runtime = new EngineRuntime({
      engineHome: engineHomeIn(other.openatelierHome),
      baseEnvironment: other.baseEnvironment,
      enginePackage: { ...locateEnginePackage(), version: '0.0.0-not-installed' },
    });
    try {
      await expect(runtime.start()).rejects.toThrow(EngineVersionMismatchError);

      expect(runtime.state.status).toBe('failed');
      expect(runtime.state.error).toContain('0.0.0-not-installed');
      expect(runtime.supervisorPid).toBeUndefined();
      // 只认这个运行时起的进程（环境里带着它的引擎数据目录）：别的 worktree 同时在跑引擎契约时，
      // 整台机器的引擎进程会来来去去，拿它前后比会误判
      const leftovers = await processesWithEnvironment(
        ENGINE_HOME_VARIABLE,
        engineHomeIn(other.openatelierHome),
      );
      expect(leftovers).toEqual([]);
    } finally {
      await runtime.stop();
      await other.dispose();
    }
  });
});
