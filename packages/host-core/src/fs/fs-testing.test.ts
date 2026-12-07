import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { isSameVolume, temporaryRoots } from './fs-testing.ts';

const temporaryRoot = temporaryRoots('openatelier-volume-');
// 设备文件系统自成一个卷，跟临时目录一定不在一起（Windows 没有它，这台测试只在 Mac、Linux 上跑）
const DEVICE_DIRECTORY = '/dev';

describe('同一个卷', () => {
  test('同一个目录、目录和它里面的东西：同一个卷', async () => {
    const root = await temporaryRoot();
    await mkdir(join(root, 'inner'));
    expect(isSameVolume(root, root)).toBe(true);
    expect(isSameVolume(root, join(root, 'inner'))).toBe(true);
  });

  test.runIf(process.platform !== 'win32')('临时目录和设备目录：不同的卷', async () => {
    expect(isSameVolume(await temporaryRoot(), DEVICE_DIRECTORY)).toBe(false);
  });
});
