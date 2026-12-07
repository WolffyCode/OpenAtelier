import { FS_READ_MAX_BYTES, RemoteError, type FsFileContent } from '@openatelier/protocol';
import type { HostTimers } from '../timers.ts';
import { deadlineOf, waitUnlessAborted } from './deadline.ts';
import { READ_TIMEOUT_MS } from './directory-cache.ts';
import type { FileSystem } from './directory-snapshot.ts';
import { remoteErrorOf, timedOut } from './fs-errors.ts';
import { normalizeAbsolutePath, type PathRules } from './host-paths.ts';

/** 读文件内容要的东西。 */
export interface FileContentContext {
  readonly fileSystem: FileSystem;
  readonly rules: PathRules;
  readonly timers: HostTimers;
}

// 照内部引擎 file-explorer/service.ts 的 isFileHandleBinary：比空格小的（制表、换行、回车除外）和 DEL 算控制字符，
// 超过三成就不当文本
const TAB = 9;
const LINE_FEED = 10;
const CARRIAGE_RETURN = 13;
const SPACE = 32;
const DELETE = 127;
const MAX_CONTROL_SHARE = 0.3;
const READ_FLAGS = 'r';

function isControlByte(byte: number): boolean {
  if (byte === DELETE) {
    return true;
  }
  const isLineControl = byte === TAB || byte === LINE_FEED || byte === CARRIAGE_RETURN;
  return byte < SPACE && !isLineControl;
}

function hasTooManyControlBytes(bytes: Uint8Array): boolean {
  let controlCount = 0;
  for (const byte of bytes) {
    if (isControlByte(byte)) {
      controlCount += 1;
    }
  }
  return bytes.length > 0 && controlCount / bytes.length > MAX_CONTROL_SHARE;
}

/**
 * 把读到的字节当文本解出来；有 0 字节、UTF-8 解不开、控制字符超过三成时不是文本，返回 `undefined`。
 * 开头的 BOM 不算进文字。`isTruncated` 时只读了前面一段，末尾没凑齐的半个字扔掉，不算解不开。
 */
function decodeText(bytes: Uint8Array, isTruncated: boolean): string | undefined {
  if (bytes.includes(0) || hasTooManyControlBytes(bytes)) {
    return undefined;
  }
  const decoder = new TextDecoder('utf-8', { fatal: true });
  try {
    // 流式解时末尾凑不齐的字节留在解码器里，不会当成解不开
    return decoder.decode(bytes, { stream: isTruncated });
  } catch {
    // 解不开正是「不是文本」的答案，原因不用往外报
    return undefined;
  }
}

function notAFile(path: string): RemoteError {
  return new RemoteError({ code: 'NOT_FOUND', message: `不是文件：${path}` });
}

// 普通文件也可能一次读不满，读到够数或者读到头为止
async function readPrefix(
  path: string,
  length: number,
  fileSystem: FileSystem,
): Promise<Uint8Array> {
  const handle = await fileSystem.open(path, READ_FLAGS);
  try {
    const bytes = new Uint8Array(length);
    let filled = 0;
    while (filled < length) {
      const { bytesRead } = await handle.read(bytes, filled, length - filled, filled);
      if (bytesRead === 0) {
        break;
      }
      filled += bytesRead;
    }
    return bytes.subarray(0, filled);
  } finally {
    await handle.close();
  }
}

async function readWithin(path: string, fileSystem: FileSystem): Promise<FsFileContent> {
  const info = await fileSystem.stat(path);
  // 先看是不是普通文件：打开管道会一直等写的一方
  if (!info.isFile()) {
    throw notAFile(path);
  }
  const mtime = info.mtime.toISOString();
  const isTruncated = info.size > FS_READ_MAX_BYTES;
  const bytes = await readPrefix(path, Math.min(info.size, FS_READ_MAX_BYTES), fileSystem);
  const text = decodeText(bytes, isTruncated);
  if (text === undefined) {
    return { kind: 'binary', size: info.size, mtime };
  }
  return { kind: 'text', text, isTruncated, size: info.size, mtime };
}

/**
 * 读一个文件（需求 0072）：是文本给文字，最多 {@link FS_READ_MAX_BYTES}，再大只给前面一段；不是文本只给大小和修改时间。
 * 符号链接读它指向的。
 * @throws `RemoteError`：不是绝对路径 `INVALID_INPUT`；不存在、是目录、不是普通文件 `NOT_FOUND`；没权限
 *   `PERMISSION_DENIED`；5 秒读不出来 `TIMEOUT`；`signal` 取消时抛取消的原因
 */
export async function readFileContent(
  target: string,
  context: FileContentContext,
  signal: AbortSignal,
): Promise<FsFileContent> {
  const path = normalizeAbsolutePath(target, context.rules);
  const deadline = deadlineOf(signal, READ_TIMEOUT_MS, context.timers);
  try {
    // 卡在系统调用里的读停不下来，到时限只是不再等它
    return await waitUnlessAborted(readWithin(path, context.fileSystem), deadline.signal);
  } catch (error) {
    if (deadline.isTimedOut()) {
      throw timedOut(path, READ_TIMEOUT_MS);
    }
    throw signal.aborted ? signal.reason : remoteErrorOf(error, path);
  } finally {
    deadline.dispose();
  }
}
