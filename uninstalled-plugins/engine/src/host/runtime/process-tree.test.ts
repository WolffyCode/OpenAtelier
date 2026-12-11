import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  descendantsOf,
  isProcessAlive,
  isProcessGroupAlive,
  listProcesses,
  processesRunningIn,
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

describe('按工作目录和可执行文件找进程', () => {
  // 引擎的 supervisor、daemon 起来以后会改自己的进程标题；macOS 上这一改把环境变量那块内存也盖了，
  // ps -E 读不到它们的环境变量，只能靠工作目录认（engine-process.ts 的 clearEnginesUnder）
  test('工作目录正好是它、可执行文件也对上才算：改了标题的照样找得到；目录差一截、在底下一层、可执行文件不同的都不算', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'oa-cwd-'));
    await mkdir(join(directory, 'inside'));
    await mkdir(`${directory}-other`);
    const keepAlive = 'setInterval(() => {}, 1000)';
    const node = (cwd: string, title?: string) =>
      spawn(
        process.execPath,
        ['-e', title === undefined ? keepAlive : `process.title = '${title}'; ${keepAlive}`],
        { cwd },
      );
    const titled = node(directory, 'Fake Supervisor');
    const plain = node(directory);
    const longer = node(`${directory}-other`);
    const inside = node(join(directory, 'inside'));
    const otherProgram = spawn('/bin/sleep', ['60'], { cwd: directory });
    try {
      // spawn 事件到的时候 exec 已经完成，工作目录和程序都定了，查一次就行；不轮询，负载高时一次 lsof 就能超过
      // expect.poll 默认的 1 秒
      await Promise.all(
        [titled, plain, longer, inside, otherProgram].map((child) => once(child, 'spawn')),
      );
      const found = await processesRunningIn(directory, process.execPath);
      expect(found).toEqual(expect.arrayContaining([titled.pid, plain.pid]));
      expect(found).not.toContain(longer.pid);
      expect(found).not.toContain(inside.pid);
      expect(found).not.toContain(otherProgram.pid);
      expect(found).not.toContain(process.pid);
    } finally {
      for (const child of [titled, plain, longer, inside, otherProgram]) {
        child.kill('SIGKILL');
      }
      await rm(directory, { recursive: true, force: true });
      await rm(`${directory}-other`, { recursive: true, force: true });
    }
  });
});
