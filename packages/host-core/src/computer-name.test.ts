import { hostname } from 'node:os';
import { describe, expect, test } from 'vitest';
import { readComputerName } from './computer-name.ts';

const SHORT_TIMEOUT_MS = 30;

// 一直读不完、也不理 signal 的读法
function neverDone(): Promise<string> {
  return new Promise(() => undefined);
}

// 机器名（需求 0300）：读到就用，读不到、读太久、读出空的都退回内核主机名，不挡 host 起来（0300 一审 S1）
describe('读机器名', () => {
  test('这台机器上读到的不是空的', async () => {
    const name = await readComputerName();
    expect(name.trim()).not.toBe('');
  });

  test('读到的去掉首尾空白', async () => {
    expect(await readComputerName(() => Promise.resolve('MacBook Pro\n'))).toBe('MacBook Pro');
  });

  test('读出空的、读的时候出错：退回内核主机名', async () => {
    expect(await readComputerName(() => Promise.resolve('  \n'))).toBe(hostname());
    expect(await readComputerName(() => Promise.reject(new Error('scutil 退出 1')))).toBe(
      hostname(),
    );
  });

  test('一直读不完：到点就退回内核主机名，不等它', async () => {
    const started = Date.now();
    expect(await readComputerName(neverDone, SHORT_TIMEOUT_MS)).toBe(hostname());
    expect(Date.now() - started).toBeLessThan(SHORT_TIMEOUT_MS * 20);
  });
});
