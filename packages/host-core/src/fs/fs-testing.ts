import { statSync } from 'node:fs';
import { lstat, mkdtemp, realpath, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { RemoteError } from '@openatelier/protocol';
import { afterEach } from 'vitest';
import type { HostTimers } from '../timers.ts';

// 文件服务几份单测共用的小帮手

/**
 * 在测试文件顶层调一次：拿到一个建临时目录的函数，每条用例建的在它结束时删掉。回的是解析过的路径
 * （macOS 的临时目录经 /var → /private/var 链过去，host 给的路径都是解析过的）。`parent` 不给就建在系统临时目录里。
 */
export function temporaryRoots(prefix: string, parent = tmpdir()): () => Promise<string> {
  const roots: string[] = [];
  afterEach(async () => {
    await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
  });
  return async () => {
    const root = await realpath(await mkdtemp(join(parent, prefix)));
    roots.push(root);
    return root;
  };
}

/** 两个路径在不在同一个卷上：设备号一样就是。 */
export function isSameVolume(first: string, second: string): boolean {
  return statSync(first).dev === statSync(second).dev;
}

/**
 * 跟 {@link temporaryRoots} 一样，但建在废纸篓所在的卷上：要真移进废纸篓的文件跨卷时系统不让移（报 512）。
 * 系统临时目录跟家目录同卷就用系统临时目录；不同卷（家目录在外置卷上）就建成家目录下的隐藏目录。
 * apps/host 的契约测试也要同样的东西，host-core 不能依赖它那边，那边另有一份。
 */
export function trashableRoots(): () => Promise<string> {
  const home = homedir();
  const parent = isSameVolume(home, tmpdir()) ? tmpdir() : home;
  return temporaryRoots('.oa-test-trash-', parent);
}

/**
 * 一次调用失败时的协议错误码。
 * @throws 调用成了，或者失败的不是 `RemoteError` 时
 */
export async function codeOf(promise: Promise<unknown>): Promise<string> {
  const error: unknown = await promise.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  if (!(error instanceof RemoteError)) {
    throw new Error(`应该是 RemoteError，实际是 ${String(error)}`);
  }
  return error.code;
}

/** 盘上现在有没有这一项；符号链接看它自己。 */
export async function exists(path: string): Promise<boolean> {
  return lstat(path).then(
    () => true,
    () => false,
  );
}

/** 手动推进的时钟：`advance` 到点的计时器按顺序调；`pendingCount` 是还没到点、没取消的有几个。 */
export function manualTimers(): HostTimers & {
  advance(milliseconds: number): void;
  pendingCount(): number;
} {
  let current = 0;
  let pending: { at: number; callback: () => void }[] = [];
  return {
    now: () => current,
    schedule(callback, delayMs) {
      const timer = { at: current + delayMs, callback };
      pending.push(timer);
      return () => {
        pending = pending.filter((candidate) => candidate !== timer);
      };
    },
    advance(milliseconds) {
      current += milliseconds;
      const due = pending.filter((timer) => timer.at <= current);
      pending = pending.filter((timer) => timer.at > current);
      for (const timer of due) {
        timer.callback();
      }
    },
    pendingCount: () => pending.length,
  };
}
