import { parseVersion } from '@openatelier/sdk';
import { expect, test } from 'vitest';
import { isSameRelease, readAppVersion } from './app-version.ts';

test('软件的完整版本号：根 package.json 的三段 + 通道，在仓库里带上提交号', () => {
  const version = parseVersion(readAppVersion());
  expect([version.major, version.minor, version.patch]).toEqual([0, 0, 0]);
  expect(version.build).toMatch(/^[0-9a-f]{8}$/);
});

test.each([
  {
    name: '只差提交号',
    running: '0.4.0-alpha+1a2b3c4d',
    expected: '0.4.0-alpha+5e6f7a8b',
    isSame: true,
  },
  {
    name: '一个带提交号一个不带',
    running: '0.4.0-beta',
    expected: '0.4.0-beta+5e6f7a8b',
    isSame: true,
  },
  {
    name: '通道不同',
    running: '0.4.0-alpha+1a2b3c4d',
    expected: '0.4.0-beta+1a2b3c4d',
    isSame: false,
  },
  { name: '三段不同', running: '0.3.0-alpha', expected: '0.4.0-alpha', isSame: false },
  { name: '老 host 记的不带通道的号', running: '0.0.0', expected: '0.0.0-alpha', isSame: false },
  { name: '锁里没记版本', running: null, expected: '0.0.0-alpha', isSame: false },
])('认同一版 host：$name', ({ running, expected, isSame }) => {
  expect(isSameRelease(running, expected)).toBe(isSame);
});
