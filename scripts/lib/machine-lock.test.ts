import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { holdMachineLock, MACHINE_LOCK_ENV } from './machine-lock.ts';

const FAST_POLL_MS = 10;
// 一个肯定不存在的进程号：macOS、Linux 的进程号都到不了这么大
const DEAD_PID = 2 ** 30;

let directory = '';
let lockPath = '';

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'machine-lock-'));
  lockPath = join(directory, 'heavy-tests.lock');
});

afterEach(() => {
  Reflect.deleteProperty(process.env, MACHINE_LOCK_ENV);
  rmSync(directory, { recursive: true, force: true });
});

test('拿到锁时建出锁文件、记下自己是谁；释放后文件没了', async () => {
  const release = await holdMachineLock({
    label: 'pnpm check:all',
    lockPath,
    pollMs: FAST_POLL_MS,
  });
  expect(existsSync(lockPath)).toBe(true);
  expect(process.env[MACHINE_LOCK_ENV]).toBe(lockPath);
  release();
  expect(existsSync(lockPath)).toBe(false);
  expect(process.env[MACHINE_LOCK_ENV]).toBeUndefined();
});

test('别人（活着的进程）拿着锁时排队等，告诉排队的人是谁在跑；对方释放后才拿到', async () => {
  // 父进程一定活着，拿它冒充另一个 worktree 里正在跑全量测试的进程
  const holder = {
    pid: process.ppid,
    cwd: 'other-worktree',
    label: 'pnpm test:e2e',
    startedAt: 'now',
  };
  writeFileSync(lockPath, JSON.stringify(holder));
  const seen: string[] = [];
  let isAcquired = false;
  const acquiring = holdMachineLock({
    label: 'pnpm check:all',
    lockPath,
    pollMs: FAST_POLL_MS,
    onWait: (current) => seen.push(current.label),
  }).then((release) => {
    isAcquired = true;
    return release;
  });
  await new Promise((resolve) => setTimeout(resolve, FAST_POLL_MS * 5));
  expect(isAcquired).toBe(false);
  expect(seen).toEqual(['pnpm test:e2e']);
  rmSync(lockPath);
  const release = await acquiring;
  expect(isAcquired).toBe(true);
  release();
});

test('拿着锁的进程已经死了（锁没释放）：把锁接过来，不会一直等', async () => {
  const stale = { pid: DEAD_PID, cwd: 'crashed', label: 'pnpm check:all', startedAt: 'earlier' };
  writeFileSync(lockPath, JSON.stringify(stale));
  const release = await holdMachineLock({ label: 'pnpm test:e2e', lockPath, pollMs: FAST_POLL_MS });
  expect(existsSync(lockPath)).toBe(true);
  release();
});

test('已经拿着锁的进程（和它的子进程）再要锁时直接用，不会自己等自己', async () => {
  const release = await holdMachineLock({
    label: 'pnpm check:all',
    lockPath,
    pollMs: FAST_POLL_MS,
  });
  const nested = await holdMachineLock({ label: 'pnpm test:e2e', lockPath, pollMs: FAST_POLL_MS });
  nested();
  expect(existsSync(lockPath)).toBe(true);
  release();
  expect(existsSync(lockPath)).toBe(false);
});
