import { expect, test } from 'vitest';
import { readComputerName } from './computer-name.ts';

// 机器名（需求 0300）：读不到也退回内核主机名，总有一个不是空的名字给界面写
test('读到的机器名不是空的', async () => {
  const name = await readComputerName();
  expect(name.trim()).not.toBe('');
});
