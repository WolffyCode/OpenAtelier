import { mkdtemp, rm, stat } from 'node:fs/promises';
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
} from './launcher.ts';
import type { AppInstallChecker, PluginSwapHold } from '@openatelier/host-core';
import type { PluginHoldAnswer } from '@openatelier/protocol';
import { listenShellSocket, type ShellSocket } from './shell-socket.ts';

const PRIVATE_FILE_MODE = 0o600;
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
): Promise<{ socket: ShellSocket; allowed: string[]; home: string }> {
  const home = await newRoot();
  const allowed: string[] = [];
  const socket = await listenShellSocket(home, {
    allowWindowCredential: (credential) => {
      if (credential.length < 8) {
        throw new Error('太短');
      }
      allowed.push(credential);
    },
    appUpdate,
    pluginSwaps,
  });
  sockets.push(socket);
  return { socket, allowed, home };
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
    const { socket } = await listening();
    const home = join(socket.path, '..');
    // 模拟上一个 host 没删：不关旧的，直接在同一个目录再开一个
    const next = await listenShellSocket(home, {
      allowWindowCredential: () => undefined,
      appUpdate: undefined,
      pluginSwaps: fakeQueue('held'),
    });
    sockets.push(next);
    expect(next.path).toBe(socket.path);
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

  test('host 不在（数据目录里没有 host.sock）：启动器抛错，由主进程决定怎么办', async () => {
    const home = await newRoot();
    await expect(holdPlugins(home)).rejects.toThrow('连不上 host.sock');
    await expect(releasePlugins(home)).rejects.toThrow('连不上 host.sock');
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
    await expect(confirmAppInstall(await newRoot(), '0.1.1-beta')).rejects.toThrow('ENOENT');
  });
});
