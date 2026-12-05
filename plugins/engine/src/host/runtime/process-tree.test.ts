import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { describe, expect, test } from 'vitest';
import {
  descendantsOf,
  isProcessAlive,
  isProcessGroupAlive,
  listProcesses,
  sendSignal,
  type ProcessEntry,
} from './process-tree.ts';

function entry(pid: number, parentPid: number): ProcessEntry {
  return { pid, parentPid, groupId: pid, command: `p${pid}` };
}

describe('进程树', () => {
  test('子孙进程包括孙子辈，不包括自己和旁支', () => {
    const table = [
      entry(1, 0),
      entry(10, 1),
      entry(11, 10),
      entry(12, 11),
      entry(20, 1),
      entry(13, 10),
    ];
    expect(
      descendantsOf(table, 10)
        .map((process) => process.pid)
        .toSorted((left, right) => left - right),
    ).toEqual([11, 12, 13]);
    expect(descendantsOf(table, 12)).toEqual([]);
  });

  test('进程表里有当前进程，带着它的父进程和进程组', async () => {
    const processes = await listProcesses();
    const self = processes.find((process) => process.pid === globalThis.process.pid);
    expect(self?.parentPid).toBe(globalThis.process.ppid);
    expect(self?.command).toContain('node');
  });

  test('退出了的进程不算活着，给它发信号返回 false', async () => {
    const child = spawn(process.execPath, ['-e', '']);
    await once(child, 'exit');
    const pid = child.pid ?? 0;

    expect(isProcessAlive(process.pid)).toBe(true);
    expect(isProcessAlive(pid)).toBe(false);
    expect(isProcessGroupAlive(pid)).toBe(false);
    expect(sendSignal(pid, 'SIGTERM')).toBe(false);
  });
});
