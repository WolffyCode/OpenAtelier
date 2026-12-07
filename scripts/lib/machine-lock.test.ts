import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import {
  describeQueue,
  hasPartialTarget,
  holdMachineLock,
  MACHINE_LOCK_ENV,
} from './machine-lock.ts';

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
    onWait: (queue) => seen.push(queue.holder?.label ?? ''),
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

const ALIVE_PID = process.ppid;

/** 在队列里放一个别人的号：领号时刻越小越靠前。 */
function ticketOf(pid: number, takenAt: number): void {
  const queueDirectory = `${lockPath}.queue`;
  mkdirSync(queueDirectory, { recursive: true });
  const holder = { pid, cwd: 'other', label: 'pnpm check:merge', startedAt: 'earlier' };
  const name = `${String(takenAt).padStart(15, '0')}-${String(pid).padStart(10, '0')}-000000.json`;
  writeFileSync(join(queueDirectory, name), JSON.stringify(holder));
}

function queueNames(): string[] {
  const queueDirectory = `${lockPath}.queue`;
  return existsSync(queueDirectory) ? readdirSync(queueDirectory) : [];
}

test('先来后到：前面有人排着（活着），锁空了也不插队；排在前面的走了才轮到自己，拿到后撤掉自己的号', async () => {
  ticketOf(ALIVE_PID, 1);
  const seen: number[] = [];
  let isAcquired = false;
  const acquiring = holdMachineLock({
    label: 'pnpm check:merge',
    lockPath,
    pollMs: FAST_POLL_MS,
    onWait: (queue) => seen.push(queue.ahead),
  }).then((release) => {
    isAcquired = true;
    return release;
  });
  await new Promise((resolve) => setTimeout(resolve, FAST_POLL_MS * 5));
  expect(isAcquired).toBe(false);
  expect(seen).toEqual([1]);
  for (const name of queueNames().slice(0, 1)) {
    rmSync(join(`${lockPath}.queue`, name));
  }
  const release = await acquiring;
  expect(queueNames()).toEqual([]);
  release();
});

test('排在前面的号，领号的进程已经没了：清掉它，不会一直等', async () => {
  ticketOf(DEAD_PID, 1);
  const release = await holdMachineLock({ label: 'pnpm test:e2e', lockPath, pollMs: FAST_POLL_MS });
  expect(existsSync(lockPath)).toBe(true);
  expect(queueNames()).toEqual([]);
  release();
});

test('排队时告诉人前面还有几个、锁在谁手里', () => {
  const holder = { pid: 1, cwd: 'wt-a', label: 'pnpm check:merge', startedAt: '00:10' };
  expect(describeQueue({ holder, ahead: 2 })).toBe(
    '排队中：前面还有 2 个；锁在 wt-a 手里，从 00:10 起在跑「pnpm check:merge」（进程 1）',
  );
  expect(describeQueue({ holder: undefined, ahead: 1 })).toBe('排队中：前面还有 1 个');
});

describe('只跑一部分（带了仓库里的文件或目录）走轻锁', () => {
  test.each([
    [['run', '--project', 'browser', 'scripts/lib'], true],
    [['test', '--project', 'chromium', 'tests/e2e/web-entry.spec.ts'], true],
    [['run', '--project', 'browser', '--project', 'node'], false],
    [['test', '--config', 'playwright.perf.config.ts'], false],
    [['run', '-t', '某条用例的名字'], false],
  ])('%j → %s', (args, isPartial) => {
    expect(hasPartialTarget(args, process.cwd())).toBe(isPartial);
  });
});

test('锁文件里记的是拿到锁的时刻，不是开始排队的时刻', async () => {
  ticketOf(ALIVE_PID, 1);
  const acquiring = holdMachineLock({ label: 'pnpm check:merge', lockPath, pollMs: FAST_POLL_MS });
  await new Promise((resolve) => setTimeout(resolve, FAST_POLL_MS * 5));
  const queued = Date.now();
  for (const name of queueNames().slice(0, 1)) {
    rmSync(join(`${lockPath}.queue`, name));
  }
  const release = await acquiring;
  const holder: { label?: string; startedAt?: string } = JSON.parse(readFileSync(lockPath, 'utf8'));
  expect(holder.label).toBe('pnpm check:merge');
  expect(Date.parse(holder.startedAt ?? '')).toBeGreaterThanOrEqual(queued);
  release();
});
