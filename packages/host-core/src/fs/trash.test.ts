import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { codeOf, exists, trashableRoots } from './fs-testing.ts';
import { moveToTrash } from './trash.ts';

// 移进主人废纸篓的东西都带这个前缀：万一没清掉，一眼认得出是测试放的
const TEST_ITEM_PREFIX = 'openatelier-trash-test-';

// 移进废纸篓的东西，验完从废纸篓里清掉。不带 force：清不掉（包括找不到）就让这条用例挂，不悄悄留在废纸篓里
const trashedItems: string[] = [];

afterEach(async () => {
  await Promise.all(trashedItems.splice(0).map((path) => rm(path, { recursive: true })));
});

const temporaryRoot = trashableRoots();

const isMac = process.platform === 'darwin';

describe('移到废纸篓', () => {
  // 真的移进这台电脑的废纸篓：移进去的是测试自己建的临时文件，验完从废纸篓里清掉
  test.runIf(isMac)(
    'Mac：文件、文件夹原处没有了，在废纸篓里；名字带引号、空格、中文也行',
    async () => {
      const root = await temporaryRoot();
      const file = join(root, `${TEST_ITEM_PREFIX}它说 "你好" 的 笔记's.md`);
      const folder = join(root, `${TEST_ITEM_PREFIX}box`);
      await writeFile(file, 'x');
      await mkdir(join(folder, 'inner'), { recursive: true });
      // 移一个记一个：第二个移失败时，第一个也照样清掉
      const trashedFile = await moveToTrash(file, 'darwin');
      trashedItems.push(trashedFile);
      const trashedFolder = await moveToTrash(folder, 'darwin');
      trashedItems.push(trashedFolder);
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
