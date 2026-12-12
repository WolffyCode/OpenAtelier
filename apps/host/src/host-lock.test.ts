import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir, uptime } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { acquireHostLock, isLockOwnerRunning, type HostLock } from './host-lock.ts';
import { deadPid } from './testing/dead-pid.ts';

const directories: string[] = [];
const locks: HostLock[] = [];

async function freshHome(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'openatelier-lock-'));
  directories.push(root);
  return join(root, 'data');
}

const VERSION = '1.2.3';

async function acquire(home: string): Promise<HostLock> {
  const attempt = await acquireHostLock(home, VERSION, false);
  if (attempt.kind !== 'acquired') {
    throw new Error('锁被别人拿着');
  }
  locks.push(attempt.lock);
  return attempt.lock;
}

async function readLockFile(home: string): Promise<unknown> {
  return JSON.parse(await readFile(join(home, 'host.lock'), 'utf8'));
}

afterEach(async () => {
  await Promise.all(locks.splice(0).map((lock) => lock.release()));
  await Promise.all(
    directories.splice(0).map((path) => rm(path, { recursive: true, force: true })),
  );
});

// 锁里记的 host.sock 路径只给人看，这里随便一个
const SOCKET = '/tmp/openatelier-501/oa-0123456789abcdef.sock';

describe('抢 host 锁', () => {
  test('数据目录不存在时按 0700 建出来，锁里记 pid、启动时间和版本，监听好以后写进端口、hostId 和 host.sock 的路径', async () => {
    const home = await freshHome();
    const lock = await acquire(home);
    expect((await stat(home)).mode & 0o777).toBe(0o700);
    expect(await readLockFile(home)).toMatchObject({
      pid: process.pid,
      version: VERSION,
      port: null,
      hostId: null,
      shellSocket: null,
    });
    await lock.update({ port: 4321, hostId: 'host_x', shellSocket: SOCKET });
    expect(await readLockFile(home)).toMatchObject({
      pid: process.pid,
      port: 4321,
      hostId: 'host_x',
      shellSocket: SOCKET,
    });
  });

  test('锁的主人还活着：拿不到，返回它记的信息', async () => {
    const home = await freshHome();
    const lock = await acquire(home);
    await lock.update({ port: 4321, hostId: 'host_x', shellSocket: SOCKET });
    const attempt = await acquireHostLock(home, '9.9.9', false);
    expect(attempt).toMatchObject({
      kind: 'held',
      owner: { pid: process.pid, version: VERSION, port: 4321 },
    });
  });

  test('旧版的 host 写的锁没有版本、模式、host.sock 的路径：照样认（换包时新版 host 会读到），这几项是 null', async () => {
    const home = await freshHome();
    await mkdir(home);
    const older = { pid: process.pid, startedAt: new Date().toISOString(), port: 1, hostId: null };
    await writeFile(join(home, 'host.lock'), JSON.stringify(older));
    const attempt = await acquireHostLock(home, VERSION, false);
    expect(attempt).toEqual({
      kind: 'held',
      owner: { ...older, version: null, isSafeMode: null, shellSocket: null },
    });
  });

  test('释放只删自己的锁：锁已经被别人接过去了就不动', async () => {
    const home = await freshHome();
    const lock = await acquire(home);
    const someoneElse = { pid: 1, startedAt: new Date().toISOString(), port: null, hostId: null };
    await writeFile(join(home, 'host.lock'), JSON.stringify(someoneElse));
    await lock.release();
    expect(await readLockFile(home)).toEqual(someoneElse);
  });

  test('锁的主人已经不在了、或者锁是上次开机前写的：确认后接过来', async () => {
    const home = await freshHome();
    await mkdir(home);
    const dead = {
      pid: await deadPid(),
      startedAt: new Date().toISOString(),
      port: 1,
      hostId: null,
    };
    await writeFile(join(home, 'host.lock'), JSON.stringify(dead));
    await acquire(home);
    expect(await readLockFile(home)).toMatchObject({ pid: process.pid });

    const otherHome = await freshHome();
    await mkdir(otherHome);
    const beforeBoot = new Date(Date.now() - (uptime() + 3600) * 1000).toISOString();
    const lockFromLastBoot = {
      pid: process.pid,
      startedAt: beforeBoot,
      version: null,
      port: 1,
      hostId: null,
    };
    expect(isLockOwnerRunning(lockFromLastBoot)).toBe(false);
    await writeFile(join(otherHome, 'host.lock'), JSON.stringify(lockFromLastBoot));
    await acquire(otherHome);
    expect(await readLockFile(otherHome)).toMatchObject({ pid: process.pid, port: null });
  });

  test('空的锁文件（建了还没写就死了）不算有人拿着', async () => {
    const home = await freshHome();
    await acquire(home);
    const lockPath = join(home, 'host.lock');
    await rm(lockPath);
    await writeFile(lockPath, '');
    await acquire(home);
    expect(await readLockFile(home)).toMatchObject({ pid: process.pid });
  });

  test('锁文件内容坏了：报错，不悄悄删掉', async () => {
    const home = await freshHome();
    await acquire(home);
    await writeFile(join(home, 'host.lock'), '{"pid":"不是数字"}');
    await expect(acquireHostLock(home, VERSION, false)).rejects.toThrow(/host\.lock/);
  });
});
