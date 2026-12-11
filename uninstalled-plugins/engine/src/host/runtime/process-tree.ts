/**
 * 引擎的进程树：supervisor 起在独立的进程组里（detached），它下面有 daemon、终端 worker、各家 CLI，
 * CLI 自己还会起子进程。停引擎时先记下整棵树，再按进程组和这份名单清干净：实测 codex 起的后台 git
 * 在引擎退出后会成为孤儿，只靠 supervisor 转发信号清不掉。
 */
import { execFile } from 'node:child_process';
import { realpath } from 'node:fs/promises';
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
// lsof 按字段输出：p 开头一行是进程号，n 开头一行是文件；只看当前用户的进程
const WORKING_DIRECTORY_ARGUMENTS = ['-a', '-d', 'cwd', '-F', 'pn', '-u'];
const PROGRAM_ARGUMENTS = ['-a', '-d', 'txt', '-F', 'pn', '-p'];
const PID_FIELD = 'p';
const NAME_FIELD = 'n';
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

// lsof 有一个进程看不到（刚退出、没权限）时退出码是 1，可它已经列出来的照样能用
async function runLsof(args: readonly string[]): Promise<string> {
  try {
    const { stdout } = await runFile('lsof', args, { maxBuffer: PROCESS_TABLE_BUFFER_BYTES });
    return stdout;
  } catch (error) {
    const stdout =
      typeof error === 'object' && error !== null && 'stdout' in error ? error.stdout : '';
    return typeof stdout === 'string' ? stdout : '';
  }
}

/** lsof 按字段的输出拆成「进程号 → 列出的文件」，文件按出现的先后。 */
function filesByPid(output: string): Map<number, string[]> {
  const files = new Map<number, string[]>();
  let pid = 0;
  for (const line of output.split('\n')) {
    if (line.startsWith(PID_FIELD)) {
      pid = Number(line.slice(PID_FIELD.length));
      files.set(pid, []);
    } else if (line.startsWith(NAME_FIELD)) {
      files.get(pid)?.push(line.slice(NAME_FIELD.length));
    }
  }
  return files;
}

/**
 * 工作目录正好是 `directory`、跑的程序正好是 `executable` 的进程（不含当前进程）。进程改了标题以后（引擎的
 * supervisor、daemon 都会改），macOS 上读不到它的环境变量，{@link processesWithEnvironment} 认不出，靠这个认。
 * 目录必须整个相等，不是前缀；比的是真路径（lsof 报的是真路径，/tmp 会写成 /private/tmp）。
 */
export async function processesRunningIn(directory: string, executable: string): Promise<number[]> {
  const [target, program] = await Promise.all([realpath(directory), realpath(executable)]);
  const userId = String(process.getuid?.());
  const inDirectory = [...filesByPid(await runLsof([...WORKING_DIRECTORY_ARGUMENTS, userId]))]
    .filter(([pid, [cwd]]) => cwd === target && pid !== process.pid)
    .map(([pid]) => pid);
  if (inDirectory.length === 0) {
    return [];
  }
  // 列出来的第一个 txt 是程序本身，后面是它载入的库
  const programs = filesByPid(await runLsof([...PROGRAM_ARGUMENTS, inDirectory.join(',')]));
  return inDirectory.filter((pid) => programs.get(pid)?.[0] === program);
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
