import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  connectProtocolClient,
  frameOf,
  HostStartError,
  startHostProcess,
  type HostProcess,
  type ProtocolClient,
} from '@openatelier/testkit/node';
import { afterEach, describe, expect, test } from 'vitest';
import { DEV_APP_VERSION } from './environment.ts';
import { deadPid } from './testing/dead-pid.ts';

const EXAMPLE_ENTRY = new URL('testing/example-host.ts', import.meta.url);
// 起进程、等它退出都要时间；握手超时那一条要等满 15 秒，强制退出那一条要等满 10 秒
const PROCESS_TEST_TIMEOUT_MS = 30_000;
const HELLO_TIMEOUT_MS = 15_000;
const STOP_TIMEOUT_MS = 10_000;
// 计时的误差：进程调度、连接建立
const TIMING_SLACK_MS = 300;

const running: HostProcess[] = [];
const temporaryDirectories: string[] = [];

async function start(options: Parameters<typeof startHostProcess>[0] = {}): Promise<HostProcess> {
  const host = await startHostProcess({ entry: EXAMPLE_ENTRY, ...options });
  running.push(host);
  return host;
}

async function temporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'openatelier-host-test-'));
  temporaryDirectories.push(directory);
  return directory;
}

async function welcomeOf(host: HostProcess) {
  const client = await connectProtocolClient(host.url);
  const reply = await client.hello(host.credential);
  return { client, reply };
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    // 访问不了就是没有：这里只关心锁文件还在不在
    return false;
  }
}

async function hostEpochOf(host: HostProcess): Promise<string> {
  const { client, reply } = await welcomeOf(host);
  client.close();
  if (reply.t !== 'welcome') {
    throw new Error(`握手被拒：${reply.reason}`);
  }
  return reply.hostEpoch;
}

// 本该起不来的 host：拿到它退出时的退出码和输出
async function startFailure(
  options: Parameters<typeof startHostProcess>[0],
): Promise<HostStartError> {
  try {
    await start(options);
  } catch (error) {
    if (error instanceof HostStartError) {
      return error;
    }
    throw error;
  }
  throw new Error('host 起来了，本该起不来');
}

function occupyPort(): Promise<Server> {
  return new Promise((resolve) => {
    const server = createServer();
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

afterEach(async () => {
  await Promise.all(running.splice(0).map((host) => host.stop()));
  await Promise.all(
    temporaryDirectories.splice(0).map((path) => rm(path, { recursive: true, force: true })),
  );
});

describe('host 进程', () => {
  test(
    '起好后标准输出只有一行 READY，标准错误是空的，日志写进数据目录的 logs/host.log',
    async () => {
      const host = await start();
      const { client } = await welcomeOf(host);
      client.close();
      expect(host.output().stdout).toBe(
        `READY ${JSON.stringify({ hostId: host.hostId, port: host.port })}\n`,
      );
      expect(host.output().stderr).toBe('');
      expect(host.hostId).toMatch(/^host_[0-9A-Z]{26}$/);
      expect(await readFile(host.logFile, 'utf8')).toContain(`在 127.0.0.1:${host.port} 上起好了`);
    },
    PROCESS_TEST_TIMEOUT_MS,
  );

  test(
    'hostId 存在数据目录里，重启后不变；hostEpoch 每次启动都换',
    async () => {
      const home = await temporaryDirectory();
      const first = await start({ home });
      const firstEpoch = await hostEpochOf(first);
      await first.stop();
      const second = await start({ home });
      expect(second.hostId).toBe(first.hostId);
      expect(await hostEpochOf(second)).not.toBe(firstEpoch);
    },
    PROCESS_TEST_TIMEOUT_MS,
  );

  test(
    '同一个数据目录已经有 host 在跑：第二个打印它的版本和地址后退出，第一个照常',
    async () => {
      const home = await temporaryDirectory();
      const first = await start({ home });
      const failure = await startFailure({ home });
      expect(failure.exit.code).toBe(0);
      const owner = {
        pid: first.child.pid,
        version: DEV_APP_VERSION,
        isSafeMode: false,
        port: first.port,
        hostId: first.hostId,
      };
      expect(failure.stdout).toBe(`RUNNING ${JSON.stringify(owner)}\n`);
      const { client, reply } = await welcomeOf(first);
      expect(reply.t).toBe('welcome');
      client.close();
    },
    PROCESS_TEST_TIMEOUT_MS,
  );

  test(
    '锁里的进程已经不在了：新的 host 接过锁照常启动',
    async () => {
      const home = await temporaryDirectory();
      const stale = {
        pid: await deadPid(),
        startedAt: new Date().toISOString(),
        port: 1,
        hostId: null,
      };
      await writeFile(join(home, 'host.lock'), JSON.stringify(stale));
      const host = await start({ home });
      const lock: unknown = JSON.parse(await readFile(join(home, 'host.lock'), 'utf8'));
      expect(lock).toMatchObject({ pid: host.child.pid, port: host.port, hostId: host.hostId });
    },
    PROCESS_TEST_TIMEOUT_MS,
  );

  test(
    '端口被占时直接报错退出，不换端口',
    async () => {
      const occupied = await occupyPort();
      const address = occupied.address();
      const port = typeof address === 'object' && address !== null ? address.port : 0;
      try {
        const failure = await startFailure({ port });
        expect(failure.exit.code).toBe(1);
        expect(failure.stdout).toBe('');
        expect(failure.stderr).toContain(`监听 127.0.0.1:${port} 失败`);
      } finally {
        occupied.close();
      }
    },
    PROCESS_TEST_TIMEOUT_MS,
  );

  test(
    '继承来的、这次不用的 OPENATELIER_* 被删掉',
    async () => {
      const host = await start({ env: { OPENATELIER_LEFTOVER: '1', OPENATELIER_E2E_PORT: '1' } });
      const { client } = await welcomeOf(host);
      client.send({ t: 'req', id: 'env', method: 'exampleControl.environment', input: {} });
      const response = await client.next(frameOf('res', 'env'));
      expect(response.result).toEqual({
        ok: true,
        output: {
          names: expect.arrayContaining([
            'OPENATELIER_HOME',
            'OPENATELIER_PORT',
            'OPENATELIER_TEST_CREDENTIAL_FILE',
          ]),
        },
      });
      expect(JSON.stringify(response.result)).not.toContain('LEFTOVER');
      expect(JSON.stringify(response.result)).not.toContain('E2E_PORT');
      client.close();
    },
    PROCESS_TEST_TIMEOUT_MS,
  );

  test(
    '连上后 15 秒内不发 hello 就断开',
    async () => {
      const host = await start();
      const client = await connectProtocolClient(host.url);
      const connectedAt = performance.now();
      const closed = await client.closed;
      expect(closed.code).toBe(4001);
      expect(performance.now() - connectedAt).toBeGreaterThan(HELLO_TIMEOUT_MS - TIMING_SLACK_MS);
    },
    PROCESS_TEST_TIMEOUT_MS,
  );
});

// host 停的时候日志里依次出现的几行：插件自己的副作用倒着撤，先是它最后登记的「停了」，
// 再是它提供的服务（订阅随之撤掉）；插件都停了才关监听和连接
const STOP_LOG_LINES = ['示例插件停了', '条目流的订阅撤了', '插件都停了', '监听和连接都关了'];

async function startWithSubscription() {
  const host = await start();
  const { client } = await welcomeOf(host);
  client.send({ t: 'sub', id: 'items', topic: 'example.items', args: {} });
  await client.next(frameOf('sub.open', 'items'));
  return { host, client };
}

// 停完以后看得到的：退出码、客户端收到的断开码、锁还在不在、日志里那几行出现的顺序
async function observeStop(host: HostProcess, client: ProtocolClient) {
  const exit = await host.exited;
  const closed = await client.closed;
  const log = await readFile(host.logFile, 'utf8');
  return {
    exit,
    closedCode: closed.code,
    hasLock: await exists(join(host.home, 'host.lock')),
    stopLog: STOP_LOG_LINES.filter((line) => log.includes(line)).toSorted(
      (first, second) => log.indexOf(first) - log.indexOf(second),
    ),
  };
}

const CLEAN_STOP = {
  exit: { code: 0, signal: null },
  closedCode: 1001,
  hasLock: false,
  stopLog: STOP_LOG_LINES,
};

describe('host 停止', () => {
  test(
    '收到 SIGTERM：先停插件（订阅随之撤掉）、再关监听和连接、放掉锁，退出码 0',
    async () => {
      const { host, client } = await startWithSubscription();
      const startedAt = performance.now();
      host.child.kill('SIGTERM');
      expect(await observeStop(host, client)).toEqual(CLEAN_STOP);
      expect(performance.now() - startedAt).toBeLessThan(STOP_TIMEOUT_MS);
    },
    PROCESS_TEST_TIMEOUT_MS,
  );

  test(
    '标准输入关闭（父进程没了）：同样停干净，退出码 0',
    async () => {
      const { host, client } = await startWithSubscription();
      host.child.stdin.end();
      expect(await observeStop(host, client)).toEqual(CLEAN_STOP);
    },
    PROCESS_TEST_TIMEOUT_MS,
  );

  test(
    '插件 10 秒还没停完：记日志后直接退出，退出码 1',
    async () => {
      const host = await start();
      const { client } = await welcomeOf(host);
      client.send({ t: 'req', id: 'hang', method: 'exampleControl.hangOnStop', input: {} });
      await client.next(frameOf('res', 'hang'));
      const startedAt = performance.now();
      host.child.kill('SIGTERM');
      const exit = await host.exited;
      expect(exit.code).toBe(1);
      expect(performance.now() - startedAt).toBeGreaterThan(STOP_TIMEOUT_MS - TIMING_SLACK_MS);
      expect(await readFile(host.logFile, 'utf8')).toContain('毫秒还没停完，直接退出');
    },
    PROCESS_TEST_TIMEOUT_MS,
  );
});
