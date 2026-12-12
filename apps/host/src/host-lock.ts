import { open, readFile, stat, unlink, mkdir } from 'node:fs/promises';
import { uptime } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

/** 锁文件里记的：谁拿着锁、什么时候起的、什么版本、在哪个端口（还没监听好时是 `null`）。 */
export interface HostLockInfo {
  readonly pid: number;
  readonly startedAt: string;
  /** host 的版本：拉起方据此决定接回它还是请它退出。记版本之前的 host 写的锁里没有，是 `null`。 */
  readonly version: string | null;
  /**
   * 是不是以安全模式起的（需求 0267）：拉起方要的模式跟它不一样就请它退出。记模式之前的 host 写的锁里没有，是 `null`（当不是）。
   */
  readonly isSafeMode: boolean | null;
  readonly port: number | null;
  readonly hostId: string | null;
  /**
   * `host.sock` 的实际路径（还没监听好时是 `null`）：只给排查的人看，文件名是哈希、看不出是哪个数据目录的。程序不读它，主进程
   * 跟 host 用同一个函数算（需求 0262）。
   */
  readonly shellSocket: string | null;
}

/** 拿到的锁。 */
export interface HostLock {
  /** 监听好以后把端口、`hostId`、`host.sock` 的路径写进锁里，第二个 host 据此告诉调用方去连谁。 */
  update(where: {
    readonly port: number;
    readonly hostId: string;
    readonly shellSocket: string;
  }): Promise<void>;
  /** 释放：只删自己的锁。 */
  release(): Promise<void>;
}

/** 抢锁的结果：抢到了，或者已经有活着的 host 拿着它。 */
export type LockAttempt =
  | { readonly kind: 'acquired'; readonly lock: HostLock }
  | { readonly kind: 'held'; readonly owner: HostLockInfo };

const LOCK_FILE_NAME = 'host.lock';
const PRIVATE_DIRECTORY_MODE = 0o700;
const PRIVATE_FILE_MODE = 0o600;
const READ_RETRY_ATTEMPTS = 10;
const READ_RETRY_DELAY_MS = 50;
const MILLISECONDS_PER_SECOND = 1000;
// os.uptime() 在有的平台上只到整秒，开机时刻因此有一秒左右的误差；只放这么多，多放一秒就多一秒把重启前写的锁当成现在的
const BOOT_INSTANT_TOLERANCE_MS = 5_000;

function errorCode(error: unknown): unknown {
  return error instanceof Error && 'code' in error ? error.code : undefined;
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

function isNullableNumber(value: unknown): value is number | null {
  return value === null || typeof value === 'number';
}

function isNullableBoolean(value: unknown): value is boolean | null {
  return value === null || typeof value === 'boolean';
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === 'string';
}

// 后来才加进锁里的一项：换包时新版的 host 会读到旧版 host 的锁（还没有这一项），当 null，别把活着的 host 的锁当成坏的
function laterFieldOf(lock: object, name: 'version' | 'shellSocket' | 'isSafeMode'): unknown {
  return Reflect.get(lock, name) ?? null;
}

function parseLockInfo(content: string): HostLockInfo | undefined {
  const value: unknown = JSON.parse(content);
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const pid: unknown = Reflect.get(value, 'pid');
  const startedAt: unknown = Reflect.get(value, 'startedAt');
  const port: unknown = Reflect.get(value, 'port');
  const hostId: unknown = Reflect.get(value, 'hostId');
  const version = laterFieldOf(value, 'version');
  const shellSocket = laterFieldOf(value, 'shellSocket');
  const isSafeMode = laterFieldOf(value, 'isSafeMode');
  const areLaterFieldsValid =
    isNullableString(version) && isNullableString(shellSocket) && isNullableBoolean(isSafeMode);
  const isValid =
    isPositiveInteger(pid) &&
    typeof startedAt === 'string' &&
    areLaterFieldsValid &&
    isNullableNumber(port) &&
    isNullableString(hostId);
  return isValid ? { pid, startedAt, version, isSafeMode, port, hostId, shellSocket } : undefined;
}

type LockRead =
  | { readonly kind: 'missing' }
  | { readonly kind: 'found'; readonly lock: HostLockInfo }
  | { readonly kind: 'retry'; readonly error: unknown };

async function readLockOnce(path: string): Promise<LockRead> {
  try {
    const content = await readFile(path, 'utf8');
    if (content === '') {
      return { kind: 'retry', error: undefined };
    }
    const lock = parseLockInfo(content);
    if (lock === undefined) {
      return { kind: 'retry', error: new Error(`${path} 的内容不对`) };
    }
    return { kind: 'found', lock };
  } catch (error) {
    // 读到写了一半的 JSON 也走这里，重试
    if (errorCode(error) === 'ENOENT') {
      return { kind: 'missing' };
    }
    return { kind: 'retry', error };
  }
}

// 照内部引擎 pid-lock.ts 的 readPidLock：刚建出来、还没写进内容的锁读到的是空，重试几次；一直是空的就是
// 建了文件还没写就死了的进程留下的，不算有人拿着
async function readLock(path: string): Promise<HostLockInfo | undefined> {
  let lastError: unknown;
  for (let attempt = 0; attempt < READ_RETRY_ATTEMPTS; attempt += 1) {
    const result = await readLockOnce(path);
    if (result.kind === 'missing') {
      return undefined;
    }
    if (result.kind === 'found') {
      return result.lock;
    }
    lastError = result.error;
    await sleep(READ_RETRY_DELAY_MS);
  }
  if (lastError === undefined) {
    return undefined;
  }
  throw new Error(`读不出 ${path}`, { cause: lastError });
}

/** 这个进程还在不在（在、但不归我们管也算在）。 */
export function isPidRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM：进程在，只是不归我们管
    return errorCode(error) === 'EPERM';
  }
}

// 进程不可能比它所在的这次开机更早：锁是上次开机写的，pid 再像活着也是别人的
function writtenDuringThisBoot(startedAt: string): boolean {
  const stamped = Date.parse(startedAt);
  if (Number.isNaN(stamped)) {
    return false;
  }
  const bootInstant = Date.now() - uptime() * MILLISECONDS_PER_SECOND;
  return stamped >= bootInstant - BOOT_INSTANT_TOLERANCE_MS;
}

/**
 * 写锁的进程还在不在：pid 活着，且锁是这次开机之后写的（重启以后 pid 可能被别的进程占了）。
 * 换包脚本的「试用中」记录也按这个口径认脚本还在不在（需求 0226）。
 */
export function isLockOwnerRunning(lock: Pick<HostLockInfo, 'pid' | 'startedAt'>): boolean {
  return writtenDuringThisBoot(lock.startedAt) && isPidRunning(lock.pid);
}

async function writeLock(path: string, info: HostLockInfo, flag: 'wx' | 'r+'): Promise<void> {
  const handle = await open(path, flag, PRIVATE_FILE_MODE);
  try {
    await handle.truncate(0);
    await handle.write(JSON.stringify(info), 0);
  } finally {
    await handle.close();
  }
}

function lockOf(path: string, mine: HostLockInfo): HostLock {
  let current = mine;
  return {
    async update(where) {
      current = { ...current, ...where };
      await writeLock(path, current, 'r+');
    },
    async release() {
      let existing: HostLockInfo | undefined;
      try {
        existing = await readLock(path);
      } catch {
        // 照内部引擎的 releasePidLock：读不出来就认不出是不是自己的，留着不删；下一个 host 抢锁时会报出来
        return;
      }
      const isMine = existing?.pid === mine.pid && existing.startedAt === mine.startedAt;
      if (isMine) {
        await unlink(path);
      }
    },
  };
}

// 锁的主人不在了：再读一遍，确认这期间没被别人换掉，再删
async function clearAbandonedLock(path: string, abandoned: HostLockInfo): Promise<void> {
  const confirmed = await readLock(path);
  const isUnchanged =
    confirmed !== undefined &&
    confirmed.pid === abandoned.pid &&
    confirmed.startedAt === abandoned.startedAt &&
    !isLockOwnerRunning(confirmed);
  if (!isUnchanged) {
    throw new Error('检查旧锁的时候锁被换掉了，可能有另一个 host 同时在启动');
  }
  await unlink(path);
}

async function removeEmptyLock(path: string): Promise<void> {
  try {
    if ((await stat(path)).size === 0) {
      await unlink(path);
    }
  } catch (error) {
    if (errorCode(error) !== 'ENOENT') {
      throw error;
    }
  }
}

/**
 * 抢 `<数据目录>/host.lock`，照内部引擎 `packages/server/src/server/pid-lock.ts`：独占方式新建；已有锁且主人还活着
 * 就是有 host 在跑；主人不在了就确认后删掉接着抢；两个进程同时抢时输的一方当作「有 host 在跑」。
 * 数据目录不存在时按 0700 建。
 * @throws 锁文件内容坏了、读写出错时
 */
export async function acquireHostLock(
  home: string,
  version: string,
  isSafeMode: boolean,
): Promise<LockAttempt> {
  await mkdir(home, { recursive: true, mode: PRIVATE_DIRECTORY_MODE });
  const path = join(home, LOCK_FILE_NAME);
  const existing = await readLock(path);
  if (existing !== undefined && isLockOwnerRunning(existing)) {
    return { kind: 'held', owner: existing };
  }
  if (existing === undefined) {
    await removeEmptyLock(path);
  } else {
    await clearAbandonedLock(path, existing);
  }
  const mine: HostLockInfo = {
    pid: process.pid,
    startedAt: new Date().toISOString(),
    version,
    isSafeMode,
    port: null,
    hostId: null,
    shellSocket: null,
  };
  try {
    await writeLock(path, mine, 'wx');
  } catch (error) {
    const winner = errorCode(error) === 'EEXIST' ? await readLock(path) : undefined;
    if (winner === undefined) {
      throw error;
    }
    return { kind: 'held', owner: winner };
  }
  return { kind: 'acquired', lock: lockOf(path, mine) };
}
