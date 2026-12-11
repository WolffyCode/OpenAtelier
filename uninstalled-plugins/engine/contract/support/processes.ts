/** 数引擎进程树里的进程：哪些是 CLI、整棵树占多少内存。 */
import { execFile } from 'node:child_process';
import { basename } from 'node:path';
import { promisify } from 'node:util';
import {
  descendantsOf,
  listProcesses,
  type ProcessEntry,
} from '../../src/host/runtime/process-tree.ts';

const runFile = promisify(execFile);
const CLI_EXECUTABLES: ReadonlySet<string> = new Set(['claude', 'codex']);
const KILOBYTES_PER_MEGABYTE = 1024;

function isCliProcess(entry: ProcessEntry): boolean {
  const executable = basename(entry.command.split(' ')[0] ?? '');
  return CLI_EXECUTABLES.has(executable);
}

/** 引擎 supervisor 下面的整棵树（不含 supervisor 自己）。 */
export async function engineTree(supervisorPid: number): Promise<ProcessEntry[]> {
  return descendantsOf(await listProcesses(), supervisorPid);
}

/** 引擎下面正在跑的 claude、codex 进程。 */
export async function cliProcesses(supervisorPid: number): Promise<ProcessEntry[]> {
  return (await engineTree(supervisorPid)).filter(isCliProcess);
}

/** supervisor 加整棵树的常驻内存，单位 MB。 */
export async function engineTreeMemoryMegabytes(supervisorPid: number): Promise<number> {
  const pids = [supervisorPid, ...(await engineTree(supervisorPid)).map((entry) => entry.pid)];
  const { stdout } = await runFile('ps', ['-o', 'rss=', '-p', pids.join(',')]);
  const kilobytes = stdout
    .split('\n')
    .filter((line) => line.trim().length > 0)
    .reduce((total, line) => total + Number(line.trim()), 0);
  return Math.round(kilobytes / KILOBYTES_PER_MEGABYTE);
}
