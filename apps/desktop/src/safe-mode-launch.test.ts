import { describe, expect, test } from 'vitest';
import {
  isSafeModeLaunch,
  isShiftHeld,
  relaunchArgumentsOf,
  SAFE_MODE_ARGUMENT,
  SHIFT_READ_TIMEOUT_MS,
  type RunScript,
} from './safe-mode-launch.ts';

const SHIFT = String(1 << 17);
const SHIFT_AND_COMMAND = String((1 << 17) | (1 << 20));
const COMMAND_ONLY = String(1 << 20);

function readerOf(run: RunScript): { readonly logs: string[]; read: () => Promise<boolean> } {
  const logs: string[] = [];
  return { logs, read: () => isShiftHeld({ run, log: (message) => logs.push(message) }) };
}

describe('以安全模式启动（需求 0267）', () => {
  test('⇧ 读到：修饰键里有 ⇧ 那一位就算按着；跑的是 JXA，时限 1 秒', async () => {
    const calls: { args: readonly string[]; timeoutMs: number }[] = [];
    const { read } = readerOf((args, timeoutMs) => {
      calls.push({ args, timeoutMs });
      return Promise.resolve(`${SHIFT_AND_COMMAND}\n`);
    });
    expect(await read()).toBe(true);
    expect(calls).toEqual([
      {
        args: ['-l', 'JavaScript', '-e', 'ObjC.import("AppKit"); $.NSEvent.modifierFlags'],
        timeoutMs: SHIFT_READ_TIMEOUT_MS,
      },
    ]);
    expect(await readerOf(() => Promise.resolve(SHIFT)).read()).toBe(true);
  });

  test('⇧ 读不到：没按、只按了 ⌘，都当没按、不记', async () => {
    for (const output of ['0', COMMAND_ONLY]) {
      const reader = readerOf(() => Promise.resolve(output));
      expect(await reader.read()).toBe(false);
      expect(reader.logs).toEqual([]);
    }
  });

  test('⇧ 读出错：osascript 失败、超时、回的不是数，都当没按，记一条', async () => {
    const failed = readerOf(() => Promise.reject(new Error('超时了')));
    expect(await failed.read()).toBe(false);
    expect(failed.logs).toEqual(['读 ⇧ 没读成，当没按：超时了']);
    const garbled = readerOf(() => Promise.resolve('execution error'));
    expect(await garbled.read()).toBe(false);
    expect(garbled.logs).toEqual(['读 ⇧ 读回来的不是数，当没按：execution error']);
  });

  test('带 --safe-mode 就是安全模式，不读 ⇧；不带时看 ⇧；测试里不读 ⇧ 就是正常模式', async () => {
    let reads = 0;
    const readShift = (isHeld: boolean) => () => {
      reads += 1;
      return Promise.resolve(isHeld);
    };
    expect(await isSafeModeLaunch(['/app', SAFE_MODE_ARGUMENT], readShift(false))).toBe(true);
    expect(reads).toBe(0);
    expect(await isSafeModeLaunch(['/app'], readShift(true))).toBe(true);
    expect(await isSafeModeLaunch(['/app'], readShift(false))).toBe(false);
    expect(await isSafeModeLaunch(['/app'], undefined)).toBe(false);
  });

  test('重开的参数：去掉可执行文件，按要不要安全模式加上或去掉 --safe-mode，不重复', () => {
    expect(relaunchArgumentsOf(['/app', '--flag'], true)).toEqual(['--flag', SAFE_MODE_ARGUMENT]);
    expect(relaunchArgumentsOf(['/app', SAFE_MODE_ARGUMENT, '--flag'], true)).toEqual([
      '--flag',
      SAFE_MODE_ARGUMENT,
    ]);
    expect(relaunchArgumentsOf(['/app', SAFE_MODE_ARGUMENT, '--flag'], false)).toEqual(['--flag']);
  });
});
