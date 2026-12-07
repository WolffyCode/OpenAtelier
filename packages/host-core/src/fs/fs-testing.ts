import { lstat, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RemoteError } from '@openatelier/protocol';
import { afterEach } from 'vitest';
import type { HostTimers } from '../timers.ts';

// 文件服务几份单测共用的小帮手

/**
 * 在测试文件顶层调一次：拿到一个建临时目录的函数，每条用例建的在它结束时删掉。回的是解析过的路径
 * （macOS 的临时目录经 /var → /private/var 链过去，host 给的路径都是解析过的）。
 */
export function temporaryRoots(prefix: string): () => Promise<string> {
  const roots: string[] = [];
  afterEach(async () => {
    await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
  });
  return async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), prefix)));
    roots.push(root);
    return root;
  };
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

/** 手动推进的时钟：`advance` 到点的计时器按顺序调。 */
export function manualTimers(): HostTimers & { advance(milliseconds: number): void } {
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
  };
}
