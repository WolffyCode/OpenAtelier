/**
 * 不稳定点：内部引擎插件装进真实 host 进程以后的样子，README 关注清单里的「装进 host」：两个服务跟着引擎
 * 起好、崩掉、恢复改可用状态，引擎的目录和不带目录的对话落在 host 给的位置，host 停的时候引擎整棵进程树跟着退出，
 * host 被强杀留下的引擎由下一个 host 清掉。起的是 apps/host 的正式入口（main.ts），协议帧直接收发。
 */
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import {
  agentsContract,
  hostStatusSchema,
  PRIVATE_WORKSPACES_DIRECTORY,
  z,
  type HostFrame,
  type ServiceStatus,
} from '@openatelier/sdk';
import {
  connectProtocolClient,
  createIsolatedEnvironment,
  frameOf,
  startHostIn,
  waitUntil,
  type HostProcess,
  type IsolatedEnvironment,
  type ProtocolClient,
} from '@openatelier/testkit/node';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import {
  engineConfigPathOf,
  engineOutputLogPathOf,
  engineSecretPathOf,
} from '../src/host/config/engine-home.ts';
import { engineSocketPathOf } from '../src/host/config/listen-address.ts';
import { descendantsOf, isProcessAlive, listProcesses } from '../src/host/runtime/process-tree.ts';
import { engineHomeIn } from './support/engine-home-in.ts';

type ServiceName = 'agents' | 'workspaces';
type Statuses = Readonly<Record<string, ServiceStatus>>;

const STATUS_SUBSCRIPTION = 'status';
const LIST_SUBSCRIPTION = 'agents-list';
const RECONNECT_SUBSCRIPTION = 'agents-list-reconnect';
const ENGINE_SERVICES: readonly ServiceName[] = ['agents', 'workspaces'];
const agentReplySchema = z.object({
  ok: z.literal(true),
  output: agentsContract.methods.get.output,
});

let environment: IsolatedEnvironment;
let host: HostProcess;
let client: ProtocolClient;
let requestCount = 0;

beforeAll(async () => {
  environment = await createIsolatedEnvironment();
  host = await startHostIn(environment);
  client = await connectProtocolClient(host.url);
  await client.hello(host.credential);
  client.send({ t: 'sub', id: STATUS_SUBSCRIPTION, topic: 'host.status', args: {} });
});

afterAll(async () => {
  client?.close();
  await host?.stop();
  await environment?.dispose();
});

/** 到现在为止客户端看到的各服务状态，按先后：`welcome` 里的一份，加上 `host.status` 的开场和每次推送。 */
function statusHistory(): Statuses[] {
  return client.frames.flatMap((frame) => statusesIn(frame));
}

function statusesIn(frame: HostFrame): Statuses[] {
  if (frame.t === 'welcome') {
    return [frame.services];
  }
  const isStatusFrame =
    (frame.t === 'sub.open' || frame.t === 'sub.event') && frame.id === STATUS_SUBSCRIPTION;
  if (!isStatusFrame) {
    return [];
  }
  return [hostStatusSchema.parse(frame.data).services];
}

async function waitForStatus(
  check: (status: ServiceStatus) => boolean,
  label: string,
): Promise<number> {
  return waitUntil(async () => {
    const history = statusHistory();
    const latest = history.at(-1);
    const isReached = ENGINE_SERVICES.every((name) => {
      const status = latest?.[name];
      return status !== undefined && check(status);
    });
    return isReached ? history.length : undefined;
  }, label);
}

async function call(method: string, input: unknown, on = client): Promise<unknown> {
  requestCount += 1;
  const id = `request-${requestCount}`;
  on.send({ t: 'req', id, method, input });
  const reply = await on.next(frameOf('res', id));
  return reply.result;
}

/** 等这个对话停下来（回合跑完）。 */
async function waitForIdle(agentId: string): Promise<void> {
  await waitUntil(async () => {
    const reply = agentReplySchema.safeParse(await call('agents.get', { agentId }));
    return reply.success && reply.data.output.status === 'idle' ? true : undefined;
  }, `对话 ${agentId} 停下来`);
}

function isOk(result: unknown): boolean {
  return typeof result === 'object' && result !== null && 'ok' in result && result.ok === true;
}

/** 连上这个 host，等到引擎起好、`agents.listProviders` 调得通。 */
async function connectWhenEngineReady(target: HostProcess): Promise<ProtocolClient> {
  const connected = await connectProtocolClient(target.url);
  await connected.hello(target.credential);
  await waitUntil(async () => {
    const isReady = isOk(await call('agents.listProviders', {}, connected));
    return isReady ? true : undefined;
  }, '引擎起好、agents.listProviders 调得通');
  return connected;
}

/** 某个进程的直接子进程。 */
async function childPidsOf(parentPid: number): Promise<number[]> {
  return (await listProcesses())
    .filter((entry) => entry.parentPid === parentPid)
    .map((entry) => entry.pid);
}

/** 从第 `since` 份起，两个服务先不可用过、后来又都可用了。 */
async function waitForRecoverySince(since: number, label: string): Promise<void> {
  await waitUntil(async () => {
    const after = statusHistory().slice(since);
    const downAt = after.findIndex((statuses) =>
      ENGINE_SERVICES.some((name) => statuses[name]?.available === false),
    );
    const isBackUp = after
      .slice(downAt + 1)
      .some((statuses) => ENGINE_SERVICES.every((name) => statuses[name]?.available === true));
    return downAt >= 0 && isBackUp ? true : undefined;
  }, label);
}

async function enginePids(): Promise<number[]> {
  return descendantsOf(await listProcesses(), host.child.pid ?? 0).map((entry) => entry.pid);
}

describe('装进 host', () => {
  test('引擎起好之前两个服务标「启动中」，起好以后变成可用，调得通', async () => {
    const reachedAt = await waitForStatus((status) => status.available, '两个服务可用');
    // 两个服务一个一个标可用，中间会有一份一个可用、一个还在启动的
    const unavailableBefore = statusHistory()
      .slice(0, reachedAt - 1)
      .flatMap((statuses) => ENGINE_SERVICES.map((name) => statuses[name]))
      .filter((status) => status?.available !== true);
    for (const status of unavailableBefore) {
      expect(status).toEqual({ available: false, reason: 'starting' });
    }
    const providers = await call('agents.listProviders', {});
    expect(providers).toMatchObject({ ok: true });
    const workspace = await call('workspaces.open', { path: environment.projectDirectory });
    expect(workspace).toMatchObject({ ok: true, output: { path: environment.projectDirectory } });
  });

  test('位置都是 host 给的：引擎的目录是出厂清单定的私有目录（引擎自己的 socket 也在里面），不带目录建的对话落在 host 的私有对话目录下', async () => {
    await waitForStatus((status) => status.available, '两个服务可用');
    const engineHome = engineHomeIn(environment.openatelierHome);
    const agentId = randomUUID();

    const created = await call('agents.create', {
      agentId,
      provider: 'claude',
      message: { messageId: randomUUID(), text: 'hello private' },
    });
    expect(created).toMatchObject({ ok: true });
    await waitForIdle(agentId);

    expect(host.userHome).toBe(environment.home);
    expect(existsSync(engineConfigPathOf(engineHome))).toBe(true);
    expect(existsSync(engineSecretPathOf(engineHome))).toBe(true);
    expect(existsSync(engineOutputLogPathOf(engineHome))).toBe(true);
    expect(existsSync(engineSocketPathOf(engineHome))).toBe(true);
    const privateRoot = join(
      await realpath(environment.openatelierHome),
      PRIVATE_WORKSPACES_DIRECTORY,
    );
    expect(created).toMatchObject({ output: { cwd: join(privateRoot, agentId) } });
  });

  test('引擎崩了：服务标「崩了」、订阅被关掉、调用回 UNAVAILABLE；重启以后恢复，重订接得上', async () => {
    client.send({ t: 'sub', id: LIST_SUBSCRIPTION, topic: 'agents.list', args: {} });
    await client.next(frameOf('sub.open', LIST_SUBSCRIPTION));
    const [supervisorPid] = (await listProcesses())
      .filter((entry) => entry.parentPid === host.child.pid)
      .map((entry) => entry.pid);
    expect(supervisorPid).toBeDefined();

    process.kill(supervisorPid ?? 0, 'SIGKILL');
    const closed = await client.next(frameOf('sub.closed', LIST_SUBSCRIPTION));
    expect(closed.error).toMatchObject({ code: 'UNAVAILABLE' });
    // 引擎按退避 1 秒后才重起，这时调用一定落在不可用的那段里
    const duringCrash = await call('agents.listProviders', {});
    expect(duringCrash).toMatchObject({ ok: false, error: { code: 'UNAVAILABLE' } });
    await waitForStatus(
      (status) => !status.available && status.reason === 'crashed',
      '两个服务标崩了',
    );
    await waitForStatus((status) => status.available, '引擎重启后两个服务恢复');

    client.send({ t: 'sub', id: LIST_SUBSCRIPTION, topic: 'agents.list', args: {} });
    const reopened = await client.next(frameOf('sub.open', LIST_SUBSCRIPTION));
    expect(reopened.mode).toBe('snapshot');
  });

  // daemon 崩了、supervisor 自己把它重起时 supervisor 一直在，盯进程退出看不出来；12-08 host 卡过心跳租约、
  // 引擎关掉连接也是同一个样子（引擎进程活着、连接没了），只是那种要把 host 卡住 45 秒才复现
  test('跟引擎的连接断了、引擎进程还在：host 连回去，订阅先关掉、恢复后重订得上，调用照常，日志记下断开和连回', async () => {
    await waitForStatus((status) => status.available, '两个服务可用');
    client.send({ t: 'sub', id: RECONNECT_SUBSCRIPTION, topic: 'agents.list', args: {} });
    await client.next(frameOf('sub.open', RECONNECT_SUBSCRIPTION));
    const [supervisorPid = 0] = await childPidsOf(host.child.pid ?? 0);
    const [daemonPid = 0] = await childPidsOf(supervisorPid);
    const statusesBefore = statusHistory().length;

    process.kill(daemonPid, 'SIGKILL');
    const closed = await client.next(frameOf('sub.closed', RECONNECT_SUBSCRIPTION));
    expect(closed.error).toMatchObject({ code: 'UNAVAILABLE' });
    await waitForRecoverySince(statusesBefore, '两个服务不可用过、又都可用了');

    client.send({ t: 'sub', id: RECONNECT_SUBSCRIPTION, topic: 'agents.list', args: {} });
    const reopened = await client.next(frameOf('sub.open', RECONNECT_SUBSCRIPTION));
    expect(reopened.mode).toBe('snapshot');
    expect(await call('agents.listProviders', {})).toMatchObject({ ok: true });
    expect(await childPidsOf(host.child.pid ?? 0)).toEqual([supervisorPid]);
    const log = await readFile(host.logFile, 'utf8');
    expect(log).toContain('重连中');
    expect(log).toContain('重新连上内部引擎');
  });

  test('host 停：引擎整棵进程树跟着退出，host 正常退出', async () => {
    const pids = await enginePids();
    expect(pids.length).toBeGreaterThan(0);

    const exit = await host.stop();

    expect(exit).toEqual({ code: 0, signal: null });
    expect(pids.filter(isProcessAlive)).toEqual([]);
  });

  // 2026-12-07 调试客户端：旧 host 被强杀，它的 supervisor、daemon 留下来占着 socket，新 host 连上去密码对不上，
  // 两个服务一直不可用
  test('host 被强杀：引擎成了孤儿；同一个数据目录上再起 host，先清掉孤儿，引擎照样连得上', async () => {
    const own = await createIsolatedEnvironment();
    const killedHost = await startHostIn(own);
    (await connectWhenEngineReady(killedHost)).close();
    const orphans = descendantsOf(await listProcesses(), killedHost.child.pid ?? 0).map(
      (entry) => entry.pid,
    );

    killedHost.child.kill('SIGKILL');
    await killedHost.exited;
    expect(orphans.filter(isProcessAlive)).not.toEqual([]);

    const nextHost = await startHostIn(own);
    try {
      (await connectWhenEngineReady(nextHost)).close();
      expect(orphans.filter(isProcessAlive)).toEqual([]);
    } finally {
      await nextHost.stop();
      // 用例没过时孤儿还在：这些是本用例起的，收掉
      for (const pid of orphans.filter(isProcessAlive)) {
        process.kill(pid, 'SIGKILL');
      }
      await own.dispose();
    }
  });
});
