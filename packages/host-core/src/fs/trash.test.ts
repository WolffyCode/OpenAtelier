import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { codeOf, exists } from './fs-testing.ts';
import { moveToTrash } from './trash.ts';

const leftovers: string[] = [];

afterEach(async () => {
  await Promise.all(leftovers.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

async function temporaryRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'openatelier-fs-trash-'));
  leftovers.push(root);
  return root;
}

const isMac = process.platform === 'darwin';

describe('移到废纸篓', () => {
  // 真的移进这台电脑的废纸篓：移进去的是测试自己建的临时文件，验完从废纸篓里清掉
  test.runIf(isMac)(
    'Mac：文件、文件夹原处没有了，在废纸篓里；名字带引号、空格、中文也行',
    async () => {
      const root = await temporaryRoot();
      const file = join(root, `它说 "你好" 的 笔记's.md`);
      const folder = join(root, 'box');
      await writeFile(file, 'x');
      await mkdir(join(folder, 'inner'), { recursive: true });
      const trashedFile = await moveToTrash(file, 'darwin');
      const trashedFolder = await moveToTrash(folder, 'darwin');
      leftovers.push(trashedFile, trashedFolder);
      expect(await exists(file)).toBe(false);
      expect(await exists(folder)).toBe(false);
      expect(await exists(trashedFile)).toBe(true);
      expect(await exists(join(trashedFolder, 'inner'))).toBe(true);
    },
  );

  test.runIf(isMac)('Mac：不存在回 NOT_FOUND', async () => {
    const root = await temporaryRoot();
    expect(await codeOf(moveToTrash(join(root, 'nope.md'), 'darwin'))).toBe('NOT_FOUND');
  });

  test('别的系统的后台还不会：回 UNAVAILABLE，东西不动', async () => {
    const root = await temporaryRoot();
    const file = join(root, 'a.md');
    await writeFile(file, 'x');
    expect(await codeOf(moveToTrash(file, 'win32'))).toBe('UNAVAILABLE');
    expect(await codeOf(moveToTrash(file, 'linux'))).toBe('UNAVAILABLE');
    expect(await exists(file)).toBe(true);
    // 需求 0071：软件里没有直接删除，不提它
    await expect(moveToTrash(file, 'linux')).rejects.toThrow('这台电脑暂时不能移到废纸篓');
    await expect(moveToTrash(file, 'linux')).rejects.not.toThrow('直接删除');
  });
});
