import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
  writeSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

// 几个 worktree、几个 agent 同时跑全量测试时，浏览器、Vitest 一起抢这台机器的 CPU，
// 端到端里等过渡、等布局的用例就时过时挂。重的测试一台机器同一时间只跑一套，其他的排队等。
// 锁文件放在系统临时目录，所有 worktree 看到的是同一个。
// 排队按先来后到（需求 0099）：等锁的先在锁旁边的队列目录里领一个号，只有排在最前面的活着的号去拿锁。
// 只跑一部分（单跑一个文件、一组用例）的走另一把轻锁：不等门槛、也不挡门槛，轻锁之间照样一次一个。

/** 拿着锁的进程把这个环境变量传给子进程：子进程里再要锁就直接用，不会自己等自己。 */
export const MACHINE_LOCK_ENV = 'OPENATELIER_MACHINE_LOCK';

// 所有 worktree 共用的锁文件
const MACHINE_LOCK_PATH = join(tmpdir(), 'openatelier-heavy-tests.lock');
const LIGHT_LOCK_PATH = join(tmpdir(), 'openatelier-light-tests.lock');
const QUEUE_SUFFIX = '.queue';
// 号的文件名：领号时刻、进程号、本进程里第几个号，各补零到固定宽度，按名字排就是先后
const TAKEN_AT_WIDTH = 15;
const PID_WIDTH = 10;
const SEQUENCE_WIDTH = 6;
const TICKET_EXTENSION = '.json';
// 这几个选项后面跟的是值不是要跑的文件：配置文件的路径不算「只跑一部分」
const VALUE_OPTIONS: ReadonlySet<string> = new Set(['--config', '-c']);

const POLL_MS = 2000;
const NO_SUCH_PROCESS = 'ESRCH';
const ALREADY_EXISTS = 'EEXIST';
const NOT_FOUND = 'ENOENT';

/** 锁文件里记的：谁拿着、在哪个目录、跑的什么、什么时候开始的。队列里每个号记的也是这些。 */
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
  /** 排队的情况变了（前面的人数、锁在谁手里）时调用，打印给人看。 */
  readonly onWait?: (queue: QueueView) => void;
}

/** 排队时看到的：前面还有几个号，锁在谁手里（锁刚空出来、排在最前的还没拿到时没有）。 */
export interface QueueView {
  readonly holder: LockHolder | undefined;
  readonly ahead: number;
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

let ticketSequence = 0;

function queueDirectoryOf(lockPath: string): string {
  return `${lockPath}${QUEUE_SUFFIX}`;
}

/** 在队列里领一个号，回号的文件路径。 */
function takeTicket(lockPath: string, holder: LockHolder): string {
  const directory = queueDirectoryOf(lockPath);
  mkdirSync(directory, { recursive: true });
  ticketSequence += 1;
  const name = [
    String(Date.now()).padStart(TAKEN_AT_WIDTH, '0'),
    String(holder.pid).padStart(PID_WIDTH, '0'),
    String(ticketSequence).padStart(SEQUENCE_WIDTH, '0'),
  ].join('-');
  const path = join(directory, `${name}${TICKET_EXTENSION}`);
  writeFileSync(path, JSON.stringify(holder));
  return path;
}

/** 排在这个号前面、领号的进程还活着的号有几个；进程没了的号顺手清掉，已经撤掉的不算。 */
function liveTicketsAhead(ticketPath: string): number {
  const directory = dirname(ticketPath);
  const ownName = basename(ticketPath);
  let alive = 0;
  for (const name of readdirSync(directory).filter((each) => each < ownName)) {
    const path = join(directory, name);
    const holder = readHolder(path);
    const isGone = holder === undefined && !existsSync(path);
    const isDead = holder !== undefined && !isAlive(holder.pid);
    if (isDead) {
      rmSync(path, { force: true });
    }
    if (!isGone && !isDead) {
      alive += 1;
    }
  }
  return alive;
}

/** 轮到自己（前面没有活着的号）且锁空着就拿下；锁在死了的进程手里就清掉。回拿没拿到、这一轮看到的排队情况。 */
function tryTurn(lockPath: string, ticketPath: string, holder: LockHolder): QueueView | undefined {
  const ahead = liveTicketsAhead(ticketPath);
  // 锁文件里记的是拿到锁的时刻，排队的人看到的「从几点起在跑」才对
  if (ahead === 0 && tryCreate(lockPath, { ...holder, startedAt: new Date().toISOString() })) {
    return undefined;
  }
  const current = readHolder(lockPath);
  if (current !== undefined && !isAlive(current.pid)) {
    removeIfHeldBy(lockPath, current.pid);
  }
  return { holder: current, ahead };
}

function isSameView(left: QueueView | undefined, right: QueueView): boolean {
  return left?.ahead === right.ahead && left.holder?.pid === right.holder?.pid;
}

/** 领号、排队，轮到自己拿到锁才返回；不管拿没拿到，号都撤掉（进程退出时也撤）。 */
async function waitForTurn(
  lockPath: string,
  request: MachineLockRequest,
  holder: LockHolder,
): Promise<void> {
  const ticketPath = takeTicket(lockPath, holder);
  const leave = (): void => rmSync(ticketPath, { force: true });
  process.on('exit', leave);
  try {
    let lastView: QueueView | undefined;
    for (
      let view = tryTurn(lockPath, ticketPath, holder);
      view !== undefined;
      view = tryTurn(lockPath, ticketPath, holder)
    ) {
      if (!isSameView(lastView, view)) {
        lastView = view;
        request.onWait?.(view);
      }
      await sleep(request.pollMs ?? POLL_MS);
    }
  } finally {
    leave();
    process.off('exit', leave);
  }
}

/**
 * 拿到这台机器上重测试的锁才返回；别人拿着、或者前面有人排着就按先来后到等，拿着锁的进程死了（锁没释放）就接过来。
 * 这个进程已经拿着这把锁（环境变量里有）时直接返回，不会自己等自己。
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
  await waitForTurn(lockPath, request, holder);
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
export function describeQueue(queue: QueueView): string {
  const ahead = `排队中：前面还有 ${String(queue.ahead)} 个`;
  if (queue.holder === undefined) {
    return ahead;
  }
  const { cwd, startedAt, label, pid } = queue.holder;
  return `${ahead}；锁在 ${cwd} 手里，从 ${startedAt} 起在跑「${label}」（进程 ${String(pid)}）`;
}

/**
 * 这条命令是不是只跑一部分：参数里有仓库里存在的文件或目录（配置文件的路径不算）。只跑一部分的走轻锁。
 */
export function hasPartialTarget(args: readonly string[], cwd: string): boolean {
  return args.some((arg, index) => {
    const isOptionValue = index > 0 && VALUE_OPTIONS.has(args[index - 1] ?? '');
    const isPath = !arg.startsWith('-') && existsSync(isAbsolute(arg) ? arg : join(cwd, arg));
    return isPath && !isOptionValue;
  });
}

/**
 * 跑测试的命令该拿哪把锁：已经拿着机器锁（门禁里套着跑的）就还是机器锁（直接放行）；只跑一部分的拿轻锁；其余拿机器锁。
 */
export function lockPathFor(args: readonly string[], cwd: string): string {
  const isInsideHeavyRun = process.env[MACHINE_LOCK_ENV] === MACHINE_LOCK_PATH;
  return !isInsideHeavyRun && hasPartialTarget(args, cwd) ? LIGHT_LOCK_PATH : MACHINE_LOCK_PATH;
}
