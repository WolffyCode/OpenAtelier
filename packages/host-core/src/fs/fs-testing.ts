import { lstat } from 'node:fs/promises';
import { RemoteError } from '@openatelier/protocol';

// 文件服务几份单测共用的两个小帮手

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
