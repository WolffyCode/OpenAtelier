// 测试 host 的废纸篓（需求 0254）：哪个卷上的东西都移得了。跨卷用换掉的改名模拟（真建一个卷要挂磁盘映像，会在访达里弹出来）
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, onTestFinished, test } from 'vitest';
import { intoTestTrash, trashedNamesOf } from './test-trash.ts';

// 跟系统一样：两头不在一个卷上时改名回 EXDEV
async function renameAcrossVolumes(): Promise<void> {
  throw Object.assign(new Error('cross-device link not permitted'), { code: 'EXDEV' });
}

async function scratchHome(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'openatelier-test-trash-'));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  return join(root, 'data');
}

// 废纸篓里原来叫 `name` 的那一项的路径（移进去的名字是「<uuid>-<原来的名字>」）
async function trashedPathOf(home: string, name: string): Promise<string> {
  const trash = join(dirname(home), '废纸篓');
  const found = (await readdir(trash)).find((entry) => entry.endsWith(`-${name}`));
  if (found === undefined) {
    throw new Error(`废纸篓里没有 ${name}`);
  }
  return join(trash, found);
}

test('跨卷（改名回 EXDEV）：文件、文件夹整个拷进废纸篓，内容都在，原处删掉', async () => {
  const home = await scratchHome();
  const file = join(dirname(home), '笔记 草稿.md');
  const folder = join(dirname(home), 'box');
  await writeFile(file, '内容');
  await mkdir(join(folder, 'inner'), { recursive: true });
  await writeFile(join(folder, 'inner', 'a.txt'), 'a');
  const moveToTrash = intoTestTrash(home, renameAcrossVolumes);

  await moveToTrash(file);
  await moveToTrash(folder);

  await expect(stat(file)).rejects.toMatchObject({ code: 'ENOENT' });
  await expect(stat(folder)).rejects.toMatchObject({ code: 'ENOENT' });
  expect(await trashedNamesOf(home)).toEqual(['box', '笔记 草稿.md']);
  expect(await readFile(await trashedPathOf(home, '笔记 草稿.md'), 'utf8')).toBe('内容');
  const trashedFolder = await trashedPathOf(home, 'box');
  expect(await readFile(join(trashedFolder, 'inner', 'a.txt'), 'utf8')).toBe('a');
});

test('东西不在回 NOT_FOUND：同卷、跨卷都一样', async () => {
  const home = await scratchHome();
  const missing = join(dirname(home), 'not-here.md');
  for (const moveToTrash of [intoTestTrash(home), intoTestTrash(home, renameAcrossVolumes)]) {
    await expect(moveToTrash(missing)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  }
});
