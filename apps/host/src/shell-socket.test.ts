import { chmod, mkdir, mkdtemp, rm, stat, symlink, unlink, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AppInstallResult } from '@openatelier/protocol';
import { afterEach, describe, expect, test } from 'vitest';
import {
  confirmAppInstall,
  holdPlugins,
  recordAppInstallResult,
  releasePlugins,
  reportUiSuspect,
} from './launcher.ts';
import type { AppInstallChecker, PluginSwapHold } from '@openatelier/host-core';
import type { PluginHoldAnswer } from '@openatelier/protocol';
import { waitUntil } from '@openatelier/testkit/node';
import {
  listenShellSocket,
  preparePrivateDirectory,
  shellSocketPathOf,
  type ShellSocket,
} from './shell-socket.ts';

const PRIVATE_FILE_MODE = 0o600;
const PRIVATE_DIRECTORY_MODE = 0o700;
// 数据目录故意又深又长、带中文和空格：放在数据目录里的话超过 Unix 套接字路径的上限 104 字节（需求 0262）
const LONG_HOME_SEGMENT = '一个很长的 数据目录 名字';
const UNIX_SOCKET_PATH_LIMIT_BYTES = 104;
const IS_TMPDIR_CASE_INSENSITIVE = existsSync(tmpdir().toUpperCase());
const QUIET = { logger: { info: () => undefined, warn: () => undefined } };
// 假 host 对这个窗口回要整页重载，别的窗口不要
const RELOADING_WINDOW = 'window-reload';
const roots: string[] = [];
const sockets: ShellSocket[] = [];

afterEach(async () => {
  await Promise.all(sockets.splice(0).map((socket) => socket.close()));
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function newRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'openatelier-sock-'));
  roots.push(root);
  return root;
}

// 一个长的数据目录（建好）
async function newHome(): Promise<string> {
  const home = join(await newRoot(), LONG_HOME_SEGMENT, LONG_HOME_SEGMENT, 'data');
  await mkdir(home, { recursive: true });
  expect(Buffer.byteLength(join(home, 'host.sock'))).toBeGreaterThan(UNIX_SOCKET_PATH_LIMIT_BYTES);
  return home;
}

const IGNORED_HANDLERS = {
  allowWindowCredential: () => undefined,
  appUpdate: undefined,
  pluginSwaps: fakeQueue('held'),
  noteUiSuspect: async () => false,
};

/** 假的插件队列：回给定的回答，记下关、开的先后。 */
function fakeQueue(answer: PluginHoldAnswer): PluginSwapHold & { readonly calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    holdForAppSwap: () => {
      calls.push('hold');
      return answer;
    },
    release: () => {
      calls.push('release');
    },
  };
}

async function listening(
  appUpdate?: AppInstallChecker,
  pluginSwaps: PluginSwapHold = fakeQueue('held'),
): Promise<{ socket: ShellSocket; allowed: string[]; suspects: string[]; home: string }> {
  const home = await newHome();
  const allowed: string[] = [];
  const suspects: string[] = [];
  const socket = await listenShellSocket(
    home,
    {
      allowWindowCredential: (credential) => {
        if (credential.length < 8) {
          throw new Error('太短');
        }
        allowed.push(credential);
      },
      appUpdate,
      pluginSwaps,
      noteUiSuspect: async (windowId, reason) => {
        suspects.push(`${windowId} ${reason}`);
        return windowId === RELOADING_WINDOW;
      },
    },
    QUIET,
  );
  sockets.push(socket);
  return { socket, allowed, suspects, home };
}

const INSTALLED: AppInstallResult = {
  format: 1,
  mode: 'install',
  outcome: 'installed',
  from: '0.1.0-beta',
  to: '0.1.1-beta',
  at: '2026-12-10T00:00:00.000Z',
};

/** 假的检查器：0.1.1-beta 能装，别的版本已撤回；记下交来的换包结果。 */
function fakeChecker(): AppInstallChecker & { readonly results: AppInstallResult[] } {
  const results: AppInstallResult[] = [];
  return {
    results,
    confirmInstall: (version) =>
      Promise.resolve(
        version === '0.1.1-beta'
          ? { verdict: 'install' as const }
          : { verdict: 'withdrawn' as const, reason: '有问题' },
      ),
    recordInstallResult: (result) => {
      results.push(result);
      return Promise.resolve();
    },
  };
}

function send(socketPath: string, call: { method: string; path: string; body?: string }) {
  return new Promise<number | undefined>((resolve, reject) => {
    const sent = request({ socketPath, method: call.method, path: call.path }, (response) => {
      response.resume();
      resolve(response.statusCode);
    });
    sent.on('error', reject);
    sent.end(call.body);
  });
}

describe('host.sock', () => {
  test('登记凭据回 204、交给 host；套接字 0600，关掉后文件删掉', async () => {
    const { socket, allowed } = await listening();
    expect((await stat(socket.path)).mode & 0o777).toBe(PRIVATE_FILE_MODE);
    const body = JSON.stringify({ credential: 'long-enough' });
    expect(await send(socket.path, { method: 'POST', path: '/window-credentials', body })).toBe(
      204,
    );
    expect(allowed).toEqual(['long-enough']);
    await socket.close();
    sockets.length = 0;
    await expect(stat(socket.path)).rejects.toThrow('ENOENT');
  });

  test('凭据缺、不是 JSON、host 不收（太短）回 400；别的路径回 404；正文太大回 413', async () => {
    const { socket, allowed } = await listening();
    const post = (body: string) =>
      send(socket.path, { method: 'POST', path: '/window-credentials', body });
    expect(await post('{}')).toBe(400);
    expect(await post('not json')).toBe(400);
    expect(await post(JSON.stringify({ credential: 'short' }))).toBe(400);
    expect(await send(socket.path, { method: 'GET', path: '/window-credentials' })).toBe(404);
    expect(await send(socket.path, { method: 'POST', path: '/other', body: '{}' })).toBe(404);
    expect(await post('x'.repeat(5000))).toBe(413);
    expect(allowed).toEqual([]);
  });

  test('上一个 host 留下的套接字文件先删掉再监听', async () => {
    const { socket, home } = await listening();
    // 模拟上一个 host 没删：不关旧的，在同一个数据目录上再开一个
    const next = await listenShellSocket(home, IGNORED_HANDLERS, QUIET);
    sockets.push(next);
    expect(next.path).toBe(socket.path);
  });
});

describe('host.sock 的路径（需求 0262）', () => {
  test('数据目录再长也是定长的短路径：在每个用户一个的私有目录里，0700；同一个数据目录换种写法是同一个', async () => {
    const home = await newHome();
    const path = shellSocketPathOf(home);
    expect(path).toMatch(/^\/tmp\/openatelier-\d+\/oa-[0-9a-f]{16}\.sock$/);
    expect(Buffer.byteLength(path)).toBeLessThan(UNIX_SOCKET_PATH_LIMIT_BYTES);
    const alias = join(await newRoot(), '指过去的 链接');
    await symlink(home, alias);
    expect(shellSocketPathOf(alias)).toBe(path);
    expect(shellSocketPathOf(join(home, '..', 'data'))).toBe(path);
    expect(shellSocketPathOf(await newHome())).not.toBe(path);
    const socket = await listenShellSocket(home, IGNORED_HANDLERS, QUIET);
    sockets.push(socket);
    expect((await stat(join(path, '..'))).mode & 0o777).toBe(PRIVATE_DIRECTORY_MODE);
  });

  // 大小写不敏感的盘（macOS 默认）才有这回事；大小写敏感的盘上换了大小写本来就不是同一个目录
  test.skipIf(!IS_TMPDIR_CASE_INSENSITIVE)(
    '大小写不敏感的盘上换了大小写：还是同一个路径（一审 S2）',
    async () => {
      const home = await newHome();
      const otherCase = home.replace('openatelier-sock-', 'OPENATELIER-SOCK-');
      expect(otherCase).not.toBe(home);
      expect(shellSocketPathOf(otherCase)).toBe(shellSocketPathOf(home));
    },
  );

  test('长数据目录上主进程经启动器登记凭据、关开插件队列都通', async () => {
    const queue = fakeQueue('held');
    const { home, socket, allowed } = await listening(undefined, queue);
    expect(socket.path).toBe(shellSocketPathOf(home));
    const body = JSON.stringify({ credential: 'long-enough' });
    expect(await send(socket.path, { method: 'POST', path: '/window-credentials', body })).toBe(
      204,
    );
    expect(allowed).toEqual(['long-enough']);
    expect(await holdPlugins(home)).toBe('held');
    await releasePlugins(home);
    expect(queue.calls).toEqual(['hold', 'release']);
  });

  test('来不及好好关（强行退出前）：同步删掉自己开的那个套接字文件；文件已经换成别人的就不动', async () => {
    const mine = await listenShellSocket(await newHome(), IGNORED_HANDLERS, QUIET);
    sockets.push(mine);
    mine.discardFileNow();
    await expect(stat(mine.path)).rejects.toThrow('ENOENT');
    const other = await listenShellSocket(await newHome(), IGNORED_HANDLERS, QUIET);
    sockets.push(other);
    // 别人在同一个路径上放了东西（测试里直接换成一个普通文件）
    await unlink(other.path);
    await writeFile(other.path, '不是我的');
    other.discardFileNow();
    expect((await stat(other.path)).isFile()).toBe(true);
    await unlink(other.path);
  });

  test('套接字文件被删了（/tmp 被系统清理）：host 自己重开，照样能用', async () => {
    const home = await newHome();
    const warnings: string[] = [];
    const socket = await listenShellSocket(home, IGNORED_HANDLERS, {
      logger: { info: () => undefined, warn: (format: unknown) => warnings.push(String(format)) },
      recheckIntervalMs: 20,
    });
    sockets.push(socket);
    await unlink(socket.path);
    await waitUntil(
      () =>
        stat(socket.path).then(
          () => true,
          () => undefined,
        ),
      '套接字文件重开',
      10_000,
    );
    expect(await holdPlugins(home)).toBe('held');
    expect(warnings.join('\n')).toContain('不见了');
  });

  test('数据目录不在：启动器报错写明是哪个数据目录', async () => {
    const missing = join(await newRoot(), '没有这个 目录');
    await expect(holdPlugins(missing)).rejects.toThrow(`数据目录 ${missing} 读不出`);
  });
});

describe('放 host.sock 的私有目录（需求 0262）', () => {
  const MY_UID = process.getuid?.() ?? 0;

  test('不在就建成 0700；已经是自己的 0700 目录照用', async () => {
    const directory = join(await newRoot(), 'openatelier-sock 目录');
    await preparePrivateDirectory(directory, MY_UID);
    expect((await stat(directory)).mode & 0o777).toBe(PRIVATE_DIRECTORY_MODE);
    await preparePrivateDirectory(directory, MY_UID);
  });

  test('有人抢先建了同名目录（属主不是自己）：不用、不改，报错写明', async () => {
    const directory = join(await newRoot(), '别人抢先建的');
    await mkdir(directory, { mode: PRIVATE_DIRECTORY_MODE });
    // 测试进程建不出别的用户的目录：按「属主应该是另一个 uid」来核，效果一样
    await expect(preparePrivateDirectory(directory, MY_UID + 1)).rejects.toThrow('属主是别的用户');
  });

  test('放的是符号链接（哪怕指向自己的 0700 目录）、普通文件、权限放宽了的目录：都不用，报错写明', async () => {
    const root = await newRoot();
    const target = join(root, '真目录');
    await mkdir(target, { mode: PRIVATE_DIRECTORY_MODE });
    const link = join(root, '链接');
    await symlink(target, link);
    await expect(preparePrivateDirectory(link, MY_UID)).rejects.toThrow('是个符号链接');
    const file = join(root, '文件');
    await writeFile(file, '');
    await expect(preparePrivateDirectory(file, MY_UID)).rejects.toThrow('不是目录');
    const loose = join(root, '放宽了');
    await mkdir(loose);
    await chmod(loose, 0o755);
    await expect(preparePrivateDirectory(loose, MY_UID)).rejects.toThrow('组和其他人也能进');
  });
});

describe('插件队列的两条路由（需求 0258）', () => {
  test('主进程经启动器关插件队列：回队列的回答，不等；再经启动器打开', async () => {
    const queue = fakeQueue('held');
    const { home } = await listening(undefined, queue);
    expect(await holdPlugins(home)).toBe('held');
    await releasePlugins(home);
    expect(queue.calls).toEqual(['hold', 'release']);
  });

  test('有插件正在换：回 busy；没有检查器（开发版不查更新）也照样能关、能开', async () => {
    const queue = fakeQueue('busy');
    const { home } = await listening(undefined, queue);
    expect(await holdPlugins(home)).toBe('busy');
    expect(queue.calls).toEqual(['hold']);
  });

  test('host 不在（没有 host.sock）：启动器抛错，由主进程决定怎么办', async () => {
    const home = await newHome();
    await expect(holdPlugins(home)).rejects.toThrow('连不上 host.sock');
    await expect(releasePlugins(home)).rejects.toThrow('连不上 host.sock');
  });
});

describe('画布可疑的路由（需求 0265）', () => {
  test('主进程经启动器报窗口的画布可疑：host 收下窗口和原因，回要不要整页重载', async () => {
    const { home, suspects } = await listening();
    expect(
      await reportUiSuspect(home, { windowId: RELOADING_WINDOW, reason: 'no-first-frame' }),
    ).toBe(true);
    expect(await reportUiSuspect(home, { windowId: 'window-stay', reason: 'unresponsive' })).toBe(
      false,
    );
    expect(suspects).toEqual([`${RELOADING_WINDOW} no-first-frame`, 'window-stay unresponsive']);
  });

  test('host 不在（没有 host.sock）：启动器抛错', async () => {
    const home = await newHome();
    await expect(
      reportUiSuspect(home, { windowId: RELOADING_WINDOW, reason: 'unresponsive' }),
    ).rejects.toThrow('连不上 host.sock');
  });
});

describe('软件更新的两条路由（需求 0225）', () => {
  test('主进程经启动器问能不能装、交上换包结果，检查器收到的就是这些', async () => {
    const checker = fakeChecker();
    const { home } = await listening(checker);
    expect(await confirmAppInstall(home, '0.1.1-beta')).toEqual({ verdict: 'install' });
    expect(await confirmAppInstall(home, '0.1.0-beta')).toEqual({
      verdict: 'withdrawn',
      reason: '有问题',
    });
    await recordAppInstallResult(home, INSTALLED);
    expect(checker.results).toEqual([INSTALLED]);
  });

  test('正文不对回 400，不交给检查器；检查器自己出错回 500', async () => {
    const checker = fakeChecker();
    const { socket } = await listening({
      ...checker,
      confirmInstall: () => Promise.reject(new Error('坏了')),
    });
    const post = (path: string, body: string) => send(socket.path, { method: 'POST', path, body });
    expect(
      await post('/app-update/install-result', JSON.stringify({ ...INSTALLED, outcome: 'x' })),
    ).toBe(400);
    expect(await post('/app-update/confirm-install', '{}')).toBe(400);
    expect(
      await post('/app-update/confirm-install', JSON.stringify({ version: '0.1.1-beta' })),
    ).toBe(500);
    expect(checker.results).toEqual([]);
  });

  test('没有检查器的 host：这两条回 404，启动器报错，调用方当「拿不到」', async () => {
    const { home } = await listening();
    await expect(confirmAppInstall(home, '0.1.1-beta')).rejects.toThrow('host 没回能不能装');
    await expect(recordAppInstallResult(home, INSTALLED)).rejects.toThrow('host 没收下换包结果');
  });

  test('host 不在（没有 host.sock）：启动器报错', async () => {
    await expect(confirmAppInstall(await newHome(), '0.1.1-beta')).rejects.toThrow('ENOENT');
  });
});
