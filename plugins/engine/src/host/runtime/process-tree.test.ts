import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { describe, expect, test } from 'vitest';
import {
  descendantsOf,
  isProcessAlive,
  isProcessGroupAlive,
  listProcesses,
  processesWithEnvironment,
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

describe('按环境变量找进程', () => {
  // 整个值相等才算：差一截、底下一层、上一层都不算。拿它去清进程的地方照这个前提（见
  // engine-process.ts 的 clearEnginesUnder），要是变成前缀匹配，就会清到别人的数据目录上
  test('整个值相等才找得到：差一截、底下一层、上一层都不算；不含当前进程', async () => {
    const value = `/tmp/oa-marker-${process.pid}`;
    const keepAlive = ['-e', 'setInterval(() => {}, 1000)'];
    const sleeping = (marker: string) =>
      spawn(process.execPath, keepAlive, {
        env: { PATH: process.env.PATH ?? '', OA_TEST_MARKER: marker },
      });
    const marked = sleeping(value);
    const longer = sleeping(`${value}-longer`);
    const inside = sleeping(`${value}/engine`);
    const outside = sleeping('/tmp');
    try {
      const found = await processesWithEnvironment('OA_TEST_MARKER', value);

      expect(found).toContain(marked.pid);
      expect(found).not.toContain(longer.pid);
      expect(found).not.toContain(inside.pid);
      expect(found).not.toContain(process.pid);
      // 反过来：拿上一层去找，找不到底下那些
      const fromOutside = await processesWithEnvironment('OA_TEST_MARKER', '/tmp');
      expect(fromOutside).toContain(outside.pid);
      expect(fromOutside).not.toContain(marked.pid);
    } finally {
      for (const child of [marked, longer, inside, outside]) {
        child.kill('SIGKILL');
      }
    }
  });
});
