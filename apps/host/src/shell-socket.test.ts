import { mkdtemp, rm, stat } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { listenShellSocket, type ShellSocket } from './shell-socket.ts';

const PRIVATE_FILE_MODE = 0o600;
const roots: string[] = [];
const sockets: ShellSocket[] = [];

afterEach(async () => {
  await Promise.all(sockets.splice(0).map((socket) => socket.close()));
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function listening(): Promise<{ socket: ShellSocket; allowed: string[] }> {
  const root = await mkdtemp(join(tmpdir(), 'openatelier-sock-'));
  roots.push(root);
  const allowed: string[] = [];
  const socket = await listenShellSocket(root, (credential) => {
    if (credential.length < 8) {
      throw new Error('太短');
    }
    allowed.push(credential);
  });
  sockets.push(socket);
  return { socket, allowed };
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
    const next = await listenShellSocket(home, () => undefined);
    sockets.push(next);
    expect(next.path).toBe(socket.path);
  });
});
