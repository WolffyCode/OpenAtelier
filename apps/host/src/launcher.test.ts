// 启动器在真实进程上验（需求 0037）：拉起的是只装示例插件的 host 入口，内部引擎起一次要好几秒，跟启动器无关。
import { spawn } from 'node:child_process';
import { createServer, type Server } from 'node:net';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { HostFrame } from '@openatelier/sdk';
import { connectProtocolClient } from '@openatelier/testkit/node';
import { afterEach, describe, expect, test } from 'vitest';
import { z } from 'zod';
import { isPidRunning } from './host-lock.ts';
import { LocalHost, type LocalHostEndpoint, type LocalHostOptions } from './launcher.ts';
import { shellSocketPathOf } from './shell-socket.ts';

type Welcome = Extract<HostFrame, { t: 'welcome' }>;

const EXAMPLE_HOST_ENTRY = fileURLToPath(new URL('testing/example-host.ts', import.meta.url));
// 起真实进程、等退避重启，机器忙时要十几秒
const LAUNCHER_TEST_TIMEOUT_MS = 60_000;
const RECONNECT_TIMEOUT_MS = 30_000;
const RETRY_EVERY_MS = 200;
// 抢端口要赶在启动器 1 秒的退避之前
const PORT_RETRY_MS = 20;
// host 拿到锁到打 READY 只有零点几秒，要在这中间停下
const LOCK_POLL_MS = 5;
// 子进程只带这些：测试机上的 OPENATELIER_* 进不去
const INHERITED_VARIABLES = ['PATH', 'LANG', 'TMPDIR'];

const roots: string[] = [];
const launchers: LocalHost[] = [];
const strays: number[] = [];

afterEach(async () => {
  await Promise.all(launchers.splice(0).map((launcher) => launcher.stop()));
  for (const pid of strays.splice(0)) {
    if (isPidRunning(pid)) {
      process.kill(pid, 'SIGKILL');
    }
  }
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

// 启动器交给 host 的版本号：host 记进锁里，接回、请退都按它比
const LAUNCHER_VERSION = '0.4.0-alpha+1a2b3c4d';

// 数据目录故意放得又深又长、带中文和空格（需求 0262：超过 Unix 套接字路径的上限 104 字节，host.sock 照样开得起来；Mac mini 的
// 家目录在外置卷上就是这种长度）
const LONG_HOME_SEGMENT = '一个很长的 数据目录 名字';
const UNIX_SOCKET_PATH_LIMIT_BYTES = 104;

async function temporaryRoot(): Promise<{ home: string; userHome: string }> {
  const root = await mkdtemp(join(tmpdir(), 'openatelier-launch-'));
  roots.push(root);
  const userHome = join(root, 'user');
  await mkdir(userHome);
  const home = join(root, LONG_HOME_SEGMENT, LONG_HOME_SEGMENT, 'data');
  // 数据目录本身由 host 建（有的用例把它换成文件）；上面几层先建好
  await mkdir(join(home, '..'), { recursive: true });
  expect(Buffer.byteLength(join(home, 'host.sock'))).toBeGreaterThan(UNIX_SOCKET_PATH_LIMIT_BYTES);
  return { home, userHome };
}

function launcherFor(
  paths: { home: string; userHome: string },
  options: Pick<LocalHostOptions, 'isSafeMode'> = {},
): LocalHost {
  const inherited = Object.fromEntries(
    INHERITED_VARIABLES.map((name) => [name, process.env[name]]),
  );
  const launcher = new LocalHost({
    ...options,
    home: paths.home,
    appVersion: LAUNCHER_VERSION,
    command: {
      executable: process.execPath,
      args: [EXAMPLE_HOST_ENTRY],
      env: { ...inherited, HOME: paths.userHome },
    },
  });
  launchers.push(launcher);
  return launcher;
}

/** 用这份地址和凭据握手，拿到 `welcome`；连不上、被拒都抛错。 */
async function welcomeOf(endpoint: LocalHostEndpoint): Promise<Welcome> {
  const client = await connectProtocolClient(endpoint.address);
  try {
    const reply = await client.hello(endpoint.credential);
    if (reply.t !== 'welcome') {
      throw new Error(`握手被拒：${reply.reason}`);
    }
    return reply;
  } finally {
    client.close();
  }
}

/** 一直试到握手成功、而且是满足条件的那一次启动。 */
async function eventuallyWelcome(
  endpoint: LocalHostEndpoint,
  isWanted: (welcome: Welcome) => boolean,
): Promise<Welcome> {
  const deadline = Date.now() + RECONNECT_TIMEOUT_MS;
  for (;;) {
    const welcome = await welcomeOf(endpoint).catch(() => undefined);
    if (welcome !== undefined && isWanted(welcome)) {
      return welcome;
    }
    if (Date.now() > deadline) {
      throw new Error(`${RECONNECT_TIMEOUT_MS} 毫秒还没连上想要的那个 host`);
    }
    await new Promise((resolve) => setTimeout(resolve, RETRY_EVERY_MS));
  }
}

async function lockOf(
  home: string,
): Promise<{ pid: number; version: string | null; shellSocket: unknown }> {
  const lock: unknown = JSON.parse(await readFile(join(home, 'host.lock'), 'utf8'));
  if (typeof lock !== 'object' || lock === null) {
    throw new Error('锁文件不对');
  }
  return {
    pid: Number(Reflect.get(lock, 'pid')),
    version: Reflect.get(lock, 'version') ?? null,
    shellSocket: Reflect.get(lock, 'shellSocket'),
  };
}

/** 等到 host 一拿到锁就返回（这时它还没起好）；`previousPid` 是上一个被杀掉的 host，它留下的锁不算。 */
async function eventuallyLocked(home: string, previousPid?: number): Promise<{ pid: number }> {
  const deadline = Date.now() + RECONNECT_TIMEOUT_MS;
  for (;;) {
    // 锁文件还没有、正写到一半都读不出来，接着等
    const lock = await lockOf(home).catch(() => undefined);
    if (lock !== undefined && lock.pid !== previousPid) {
      return lock;
    }
    if (Date.now() > deadline) {
      throw new Error(`${RECONNECT_TIMEOUT_MS} 毫秒还没有 host 拿到锁`);
    }
    await new Promise((resolve) => setTimeout(resolve, LOCK_POLL_MS));
  }
}

/** 占住本机回环上的这个端口；刚被杀掉的进程放掉端口要一点时间，占不上就再试。 */
async function occupy(port: number): Promise<Server> {
  const deadline = Date.now() + RECONNECT_TIMEOUT_MS;
  for (;;) {
    const server = createServer();
    const isListening = await new Promise<boolean>((resolve) => {
      server.once('error', () => resolve(false));
      server.listen(port, '127.0.0.1', () => resolve(true));
    });
    if (isListening) {
      return server;
    }
    if (Date.now() > deadline) {
      throw new Error(`占不上端口 ${port}`);
    }
    await new Promise((resolve) => setTimeout(resolve, PORT_RETRY_MS));
  }
}

async function exists(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false,
  );
}

describe('本机 host 的启动器', () => {
  test(
    '没有 host 时拉起一个；它被杀掉后重新拉起，地址和凭据不变，换了一次启动',
    async () => {
      const paths = await temporaryRoot();
      const launcher = launcherFor(paths);
      const endpoint = await launcher.start();
      const first = await welcomeOf(endpoint);
      process.kill((await lockOf(paths.home)).pid, 'SIGKILL');
      const second = await eventuallyWelcome(
        endpoint,
        (welcome) => welcome.hostEpoch !== first.hostEpoch,
      );
      expect(second.hostId).toBe(first.hostId);
      expect(launcher.current()).toEqual(endpoint);
    },
    LAUNCHER_TEST_TIMEOUT_MS,
  );

  test(
    '重新拉起时原来的端口被别人占了：换一个端口，告诉使用方地址变了，凭据不变',
    async () => {
      const paths = await temporaryRoot();
      const launcher = launcherFor(paths);
      const endpoint = await launcher.start();
      const moved = new Promise<LocalHostEndpoint>((resolve) => launcher.onEndpointChange(resolve));
      process.kill((await lockOf(paths.home)).pid, 'SIGKILL');
      // 重新拉起前要退避 1 秒：趁这段时间占住原来的端口
      const squatter = await occupy(Number(new URL(endpoint.address).port));
      try {
        const next = await moved;
        expect(next.address).not.toBe(endpoint.address);
        expect(next.credential).toBe(endpoint.credential);
        await welcomeOf(next);
      } finally {
        await new Promise((resolve) => squatter.close(resolve));
      }
    },
    LAUNCHER_TEST_TIMEOUT_MS,
  );

  test(
    '装更新前停（需求 0226）：接上的、别人拉起的同版本 host 也请它退出，数据目录上不再有 host',
    async () => {
      const paths = await temporaryRoot();
      const owner = launcherFor(paths);
      await owner.start();
      const attached = launcherFor(paths);
      await attached.start();
      const { pid } = await lockOf(paths.home);

      await attached.stopIncludingAttached();

      // 拉起它的那一方随后可能再拉起一个新的（由 afterEach 停掉）；这里只看原来那个退了
      expect(isPidRunning(pid)).toBe(false);
    },
    LAUNCHER_TEST_TIMEOUT_MS,
  );

  test(
    '已经有同版本的 host：接上它、登记自己的凭据；它停了由接上的一方拉起自己的；停下时接上的不动、自己拉起的停干净',
    async () => {
      const paths = await temporaryRoot();
      const owner = launcherFor(paths);
      const ownerEndpoint = await owner.start();
      const attached = launcherFor(paths);
      const attachedEndpoint = await attached.start();
      expect(attachedEndpoint.address).toBe(ownerEndpoint.address);
      expect(attachedEndpoint.credential).not.toBe(ownerEndpoint.credential);
      const shared = await welcomeOf(attachedEndpoint);

      await owner.stop();
      const replacement = await eventuallyWelcome(
        attachedEndpoint,
        (welcome) => welcome.hostEpoch !== shared.hostEpoch,
      );
      expect(replacement.hostId).toBe(shared.hostId);
      await expect(welcomeOf(ownerEndpoint)).rejects.toThrow('bad-credential');

      const { pid, shellSocket } = await lockOf(paths.home);
      // 锁里写着实际的 host.sock 路径，跟主进程算的是同一个（需求 0262）
      const socketPath = shellSocketPathOf(paths.home);
      expect(shellSocket).toBe(socketPath);
      await attached.stop();
      expect(isPidRunning(pid)).toBe(false);
      expect(await exists(join(paths.home, 'host.lock'))).toBe(false);
      expect(await exists(socketPath)).toBe(false);
    },
    LAUNCHER_TEST_TIMEOUT_MS,
  );

  test(
    '在跑的 host 版本不一样：请它退出（SIGTERM），再拉起自己这一版',
    async () => {
      const paths = await temporaryRoot();
      // 装作一个旧版本的 host：活着的进程拿着锁，锁里记的是旧版本；收到 SIGTERM 就退出
      const old = spawn(process.execPath, [
        '-e',
        "process.on('SIGTERM', () => process.exit(0)); setInterval(() => {}, 1000);",
      ]);
      const oldPid = old.pid ?? 0;
      strays.push(oldPid);
      await mkdir(paths.home, { recursive: true });
      const oldLock = {
        pid: oldPid,
        startedAt: new Date().toISOString(),
        version: '0.0.0-old',
        port: 1,
        hostId: 'host_old',
      };
      await writeFile(join(paths.home, 'host.lock'), JSON.stringify(oldLock));
      const endpoint = await launcherFor(paths).start();
      expect(isPidRunning(oldPid)).toBe(false);
      expect(old.signalCode ?? old.exitCode).toBe(0);
      await welcomeOf(endpoint);
      expect((await lockOf(paths.home)).version).toBe(LAUNCHER_VERSION);
    },
    LAUNCHER_TEST_TIMEOUT_MS,
  );

  test(
    '以安全模式启动：同版本的 host 在跑也不接上，请它退出、拉起自己的，握手写着安全模式（需求 0267）',
    async () => {
      const paths = await temporaryRoot();
      const normal = await launcherFor(paths).start();
      expect((await welcomeOf(normal)).safeMode).toBe(false);
      const { pid } = await lockOf(paths.home);
      const safe = await launcherFor(paths, { isSafeMode: true }).start();
      expect(isPidRunning(pid)).toBe(false);
      expect((await welcomeOf(safe)).safeMode).toBe(true);
    },
    LAUNCHER_TEST_TIMEOUT_MS,
  );

  test(
    '普通启动碰到在跑的安全模式 host：也不接上，请它退出、拉起自己的（需求 0267，两个方向一样）',
    async () => {
      const paths = await temporaryRoot();
      const safe = await launcherFor(paths, { isSafeMode: true }).start();
      expect((await welcomeOf(safe)).safeMode).toBe(true);
      const { pid } = await lockOf(paths.home);
      const normal = await launcherFor(paths).start();
      expect(isPidRunning(pid)).toBe(false);
      expect((await welcomeOf(normal)).safeMode).toBe(false);
    },
    LAUNCHER_TEST_TIMEOUT_MS,
  );

  test(
    '还没起好就停下：等这个 host 停干净才返回，start 报错',
    async () => {
      const paths = await temporaryRoot();
      const launcher = launcherFor(paths);
      const startFailure = launcher.start().catch(String);
      const { pid } = await eventuallyLocked(paths.home);
      strays.push(pid);
      await launcher.stop();
      expect(isPidRunning(pid)).toBe(false);
      expect(await exists(join(paths.home, 'host.lock'))).toBe(false);
      expect(await startFailure).toContain('启动器已经停下了');
    },
    LAUNCHER_TEST_TIMEOUT_MS,
  );

  test(
    '重新拉起的半路上停下：也等那个 host 停干净才返回',
    async () => {
      const paths = await temporaryRoot();
      const launcher = launcherFor(paths);
      await launcher.start();
      const first = await lockOf(paths.home);
      process.kill(first.pid, 'SIGKILL');
      const second = await eventuallyLocked(paths.home, first.pid);
      strays.push(second.pid);
      await launcher.stop();
      expect(isPidRunning(second.pid)).toBe(false);
      expect(await exists(join(paths.home, 'host.lock'))).toBe(false);
    },
    LAUNCHER_TEST_TIMEOUT_MS,
  );

  test(
    '起不来时 start 报错，带上 host 的标准错误',
    async () => {
      const paths = await temporaryRoot();
      // 数据目录是个文件：host 建不了目录，打一行原因后退出
      await writeFile(paths.home, '');
      await expect(launcherFor(paths).start()).rejects.toThrow('host 启动失败');
    },
    LAUNCHER_TEST_TIMEOUT_MS,
  );
});

describe('交给 host 的更新变量（需求 0225）', () => {
  const PROBE_ENTRY = fileURLToPath(new URL('testing/update-env-probe-host.ts', import.meta.url));
  const seenSchema = z.object({
    context: z.string().nullable(),
    proxy: z.string().nullable(),
    seeds: z.string().nullable(),
  });
  // 登录 shell 里留着的旧值：启动器不能让它们漏给 host
  const STALE = {
    OPENATELIER_UPDATE_CONTEXT: '{"stale":true}',
    OPENATELIER_UPDATE_PROXY: 'http://stale-proxy.invalid:1',
    OPENATELIER_SEEDS_DIRECTORY: '/stale/plugins',
  };
  const CONTEXT = {
    indexPublicKey: 'cHVibGljLWtleQ==',
    certificateSha1: '00112233445566778899AABBCCDDEEFF00112233',
    baseUrl: 'https://github.com',
    appBundle: 'Applications/OpenAtelier Beta.app',
    appName: 'OpenAtelier Beta',
    bundleId: 'com.wolffycode.openatelier.beta',
  };

  /** 用假 host 起一次，看它拿到的两个更新变量。 */
  async function variablesSeenBy(
    appUpdate: LocalHostOptions['appUpdate'],
    seedsDirectory?: string,
  ): Promise<z.output<typeof seenSchema>> {
    const paths = await temporaryRoot();
    const probeFile = join(paths.userHome, 'probe.json');
    const launcher = new LocalHost({
      home: paths.home,
      appVersion: LAUNCHER_VERSION,
      appUpdate,
      seedsDirectory,
      command: {
        executable: process.execPath,
        args: [PROBE_ENTRY],
        env: { PATH: process.env.PATH, ...STALE, OPENATELIER_TEST_PROBE_FILE: probeFile },
      },
    });
    launchers.push(launcher);
    await launcher.start();
    return seenSchema.parse(JSON.parse(await readFile(probeFile, 'utf8')));
  }

  test(
    '主进程判了直连：host 拿不到登录 shell 里留着的旧代理',
    async () => {
      const seen = await variablesSeenBy({ context: CONTEXT, proxy: undefined });
      expect(seen).toEqual({ context: JSON.stringify(CONTEXT), proxy: null, seeds: null });
    },
    LAUNCHER_TEST_TIMEOUT_MS,
  );

  test(
    '给了代理就交给 host 这一个',
    async () => {
      const seen = await variablesSeenBy({ context: CONTEXT, proxy: 'http://127.0.0.1:7897' });
      expect(seen.proxy).toBe('http://127.0.0.1:7897');
    },
    LAUNCHER_TEST_TIMEOUT_MS,
  );

  test(
    '没给更新（开发版、ad-hoc 签的包）：继承来的旧上下文、旧代理都不给 host',
    async () => {
      expect(await variablesSeenBy(undefined)).toEqual({ context: null, proxy: null, seeds: null });
    },
    LAUNCHER_TEST_TIMEOUT_MS,
  );

  test(
    '打包的应用给了种子目录（需求 0268）：交给 host 这一个；没给时继承来的旧值不漏给 host（上面几条）',
    async () => {
      const seen = await variablesSeenBy(
        undefined,
        '/Applications/A.app/Contents/Resources/app/plugins',
      );
      expect(seen.seeds).toBe('/Applications/A.app/Contents/Resources/app/plugins');
    },
    LAUNCHER_TEST_TIMEOUT_MS,
  );
});
