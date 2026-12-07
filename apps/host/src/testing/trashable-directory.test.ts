import { mkdir, rm, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { isSameVolume, makeTrashableDirectory } from './trashable-directory.ts';

// 设备文件系统自成一个卷，跟别的目录一定不在一起
const DEVICE_DIRECTORY = '/dev';

describe('能移进废纸篓的临时目录', () => {
  test('同一个目录、目录和它里面的东西是同一个卷；设备目录是另一个卷', async () => {
    const directory = await makeTrashableDirectory();
    try {
      await mkdir(join(directory, 'inner'));
      expect(isSameVolume(directory, join(directory, 'inner'))).toBe(true);
      expect(isSameVolume(directory, DEVICE_DIRECTORY)).toBe(false);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test('建在家目录所在的卷上，名字带 .oa-test-trash- 前缀', async () => {
    const directory = await makeTrashableDirectory();
    try {
      expect(isSameVolume(directory, homedir())).toBe(true);
      expect(directory).toMatch(/\/\.oa-test-trash-[^/]+$/);
      expect((await stat(directory)).isDirectory()).toBe(true);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
