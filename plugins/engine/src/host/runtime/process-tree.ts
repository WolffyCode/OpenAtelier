/**
 * 引擎的进程树：supervisor 起在独立的进程组里（detached），它下面有 daemon、终端 worker、各家 CLI，
 * CLI 自己还会起子进程。停引擎时先记下整棵树，再按进程组和这份名单清干净：实测 codex 起的后台 git
 * 在引擎退出后会成为孤儿，只靠 supervisor 转发信号清不掉。
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

/** 进程表里的一行。 */
export interface ProcessEntry {
  readonly pid: number;
  readonly parentPid: number;
  readonly groupId: number;
  readonly command: string;
}

const runFile = promisify(execFile);
const PROCESS_TABLE_ARGUMENTS = ['-axo', 'pid=,ppid=,pgid=,command='];
// -E 把每个进程的环境变量接在命令行后面；只看当前用户的进程（别人的也读不到）
const ENVIRONMENT_TABLE_ARGUMENTS = ['-E', '-o', 'pid=,command=', '-U'];
const LEADING_PID_PATTERN = /^\s*(\d+)\s/;
const PROCESS_LINE_PATTERN = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/;
const PROCESS_TABLE_BUFFER_BYTES = 16_777_216;
const NO_SUCH_PROCESS = 'ESRCH';
const NOT_PERMITTED = 'EPERM';

function parseProcessLine(line: string): ProcessEntry | undefined {
  const match = PROCESS_LINE_PATTERN.exec(line);
  if (match === null) {
    return undefined;
  }
  const [, pid = '', parentPid = '', groupId = '', command = ''] = match;
  return { pid: Number(pid), parentPid: Number(parentPid), groupId: Number(groupId), command };
}

/** 读整张进程表。 */
export async function listProcesses(): Promise<ProcessEntry[]> {
  const { stdout } = await runFile('ps', PROCESS_TABLE_ARGUMENTS, {
    maxBuffer: PROCESS_TABLE_BUFFER_BYTES,
  });
  return stdout
    .split('\n')
    .map(parseProcessLine)
    .filter((entry): entry is ProcessEntry => entry !== undefined);
}

/** 某个进程下面的全部子孙进程（不含它自己）。 */
export function descendantsOf(processes: readonly ProcessEntry[], rootPid: number): ProcessEntry[] {
  const childrenByParent = Map.groupBy(processes, (entry) => entry.parentPid);
  const descendants: ProcessEntry[] = [];
  const pending = [rootPid];
  for (let parentPid = pending.pop(); parentPid !== undefined; parentPid = pending.pop()) {
    for (const child of childrenByParent.get(parentPid) ?? []) {
      descendants.push(child);
      pending.push(child.pid);
    }
  }
  return descendants;
}

/**
 * 环境变量里带着 `name=value` 的进程（不含当前进程）。子孙进程的父进程死了以后会被系统接走、离开原来的
 * 进程树，有的还换了进程组，但环境变量是一路继承下来的，靠它还认得出是谁起的。
 */
export async function processesWithEnvironment(name: string, value: string): Promise<number[]> {
  const { stdout } = await runFile(
    'ps',
    [...ENVIRONMENT_TABLE_ARGUMENTS, String(process.getuid?.())],
    {
      maxBuffer: PROCESS_TABLE_BUFFER_BYTES,
    },
  );
  const marker = ` ${name}=${value}`;
  return stdout
    .split('\n')
    .filter((line) => line.includes(`${marker} `) || line.endsWith(marker))
    .map((line) => Number(LEADING_PID_PATTERN.exec(line)?.[1]))
    .filter((pid) => Number.isInteger(pid) && pid !== process.pid);
}

function errorCodeOf(error: unknown): unknown {
  return typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;
}

/** 给一个进程（target 为正）或一个进程组（target 为负的组号）发信号；对方已经不在时返回 false。 */
export function sendSignal(target: number, signal: NodeJS.Signals | 0): boolean {
  try {
    process.kill(target, signal);
    return true;
  } catch (error) {
    const code = errorCodeOf(error);
    if (code === NO_SUCH_PROCESS) {
      return false;
    }
    // 进程在、只是不让发信号：对「还在不在」来说算在
    if (code === NOT_PERMITTED) {
      return true;
    }
    throw error;
  }
}

/** 进程还在不在。 */
export function isProcessAlive(pid: number): boolean {
  return sendSignal(pid, 0);
}

/** 进程组里还有没有进程。 */
export function isProcessGroupAlive(groupId: number): boolean {
  return sendSignal(-groupId, 0);
}
