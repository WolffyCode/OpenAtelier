import { openSync, readFileSync, unlinkSync, writeSync, closeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

// 几个 worktree、几个 agent 同时跑全量测试时，浏览器、Vitest 一起抢这台机器的 CPU，
// 端到端里等过渡、等布局的用例就时过时挂。重的测试一台机器同一时间只跑一套，其他的排队等。
// 锁文件放在系统临时目录，所有 worktree 看到的是同一个。

/** 拿着锁的进程把这个环境变量传给子进程：子进程里再要锁就直接用，不会自己等自己。 */
export const MACHINE_LOCK_ENV = 'OPENATELIER_MACHINE_LOCK';

// 所有 worktree 共用的锁文件
const MACHINE_LOCK_PATH = join(tmpdir(), 'openatelier-heavy-tests.lock');

const POLL_MS = 2000;
const NO_SUCH_PROCESS = 'ESRCH';
const ALREADY_EXISTS = 'EEXIST';
const NOT_FOUND = 'ENOENT';

/** 锁文件里记的：谁拿着、在哪个目录、跑的什么、什么时候开始的。 */
interface LockHolder {
  readonly pid: number;
  readonly cwd: string;
  readonly label: string;
  readonly startedAt: string;
}

/** {@link holdMachineLock} 的输入。 */
export interface MachineLockRequest {
  /** 跑的是什么，排队的人会看到，比如「pnpm check:all」。 */
  readonly label: string;
  /** 测试里换成临时文件；平时用 {@link MACHINE_LOCK_PATH}。 */
  readonly lockPath?: string;
  readonly pollMs?: number;
  /** 排队时打印给人看的话。 */
  readonly onWait?: (holder: LockHolder) => void;
}

function errorCode(error: unknown): string | undefined {
  return error instanceof Error && 'code' in error && typeof error.code === 'string'
    ? error.code
    : undefined;
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // 别人的进程会报没有权限（EPERM），那也是活着的；只有「没有这个进程」才算死了
    return errorCode(error) !== NO_SUCH_PROCESS;
  }
}

function isLockHolder(value: unknown): value is LockHolder {
  return (
    typeof value === 'object' &&
    value !== null &&
    'pid' in value &&
    typeof value.pid === 'number' &&
    'cwd' in value &&
    typeof value.cwd === 'string' &&
    'label' in value &&
    typeof value.label === 'string' &&
    'startedAt' in value &&
    typeof value.startedAt === 'string'
  );
}

function readHolder(lockPath: string): LockHolder | undefined {
  try {
    const parsed: unknown = JSON.parse(readFileSync(lockPath, 'utf8'));
    return isLockHolder(parsed) ? parsed : undefined;
  } catch (error) {
    // 刚被释放（文件没了），或者对方刚建出文件还没写完：都当作这一轮没看清，下一轮再看
    if (errorCode(error) === NOT_FOUND || error instanceof SyntaxError) {
      return undefined;
    }
    throw error;
  }
}

/** 试着建锁文件；建成了就是拿到了锁。 */
function tryCreate(lockPath: string, holder: LockHolder): boolean {
  try {
    const descriptor = openSync(lockPath, 'wx');
    writeSync(descriptor, JSON.stringify(holder));
    closeSync(descriptor);
    return true;
  } catch (error) {
    if (errorCode(error) === ALREADY_EXISTS) {
      return false;
    }
    throw error;
  }
}

function removeIfHeldBy(lockPath: string, pid: number): void {
  if (readHolder(lockPath)?.pid === pid) {
    unlinkSync(lockPath);
  }
}

/**
 * 拿到这台机器上重测试的锁才返回；别人拿着就排队等，拿着锁的进程死了（锁没释放）就接过来。
 * 这个进程已经拿着锁（环境变量里有）时直接返回，不会自己等自己。
 *
 * @returns 释放锁的函数；进程退出时也会自动释放
 */
export async function holdMachineLock(request: MachineLockRequest): Promise<() => void> {
  const lockPath = request.lockPath ?? MACHINE_LOCK_PATH;
  if (process.env[MACHINE_LOCK_ENV] === lockPath) {
    return () => undefined;
  }
  const holder = {
    pid: process.pid,
    cwd: process.cwd(),
    label: request.label,
    startedAt: new Date().toISOString(),
  };
  let lastSeenPid: number | undefined;
  while (!tryCreate(lockPath, holder)) {
    const current = readHolder(lockPath);
    if (current !== undefined && !isAlive(current.pid)) {
      removeIfHeldBy(lockPath, current.pid);
    } else if (current !== undefined && current.pid !== lastSeenPid) {
      lastSeenPid = current.pid;
      request.onWait?.(current);
    }
    await sleep(request.pollMs ?? POLL_MS);
  }
  process.env[MACHINE_LOCK_ENV] = lockPath;
  const release = (): void => {
    removeIfHeldBy(lockPath, process.pid);
    process.off('exit', release);
    Reflect.deleteProperty(process.env, MACHINE_LOCK_ENV);
  };
  process.on('exit', release);
  return release;
}

/** 排队时给人看的一句话。 */
export function describeHolder(holder: LockHolder): string {
  return `排队中：${holder.cwd} 从 ${holder.startedAt} 起在跑「${holder.label}」（进程 ${String(holder.pid)}），它跑完就轮到这里`;
}
