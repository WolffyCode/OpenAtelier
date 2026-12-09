import * as nodeFs from 'node:fs/promises';
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  readlink,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, posix } from 'node:path';
import { RemoteError } from '@openatelier/protocol';
import { afterEach, describe, expect, test } from 'vitest';
import { codeOf, exists } from './fs-testing.ts';
import { copyPath, createFile, movePath, type FileOperationContext } from './file-operations.ts';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

/**
 * 一个临时目录当「盘」，里面的 `home` 当用户的主目录、`host` 当 host 的数据目录、`trash` 当废纸篓：
 * 移到废纸篓的按先后记在 `trashed`，不碰这台电脑真的废纸篓。
 */
async function setup(): Promise<{
  root: string;
  context: FileOperationContext;
  trashed: string[];
}> {
  const root = await mkdtemp(join(tmpdir(), 'openatelier-fs-operations-'));
  roots.push(root);
  await mkdir(join(root, 'home/work'), { recursive: true });
  await mkdir(join(root, 'host'));
  await mkdir(join(root, 'trash'));
  const trashed: string[] = [];
  const context: FileOperationContext = {
    fileSystem: nodeFs,
    rules: { path: posix },
    hasPackages: true,
    protectedPaths: [join(root, 'home'), join(root, 'host')],
    moveToTrash: async (path) => {
      const inTrash = join(root, 'trash', `${String(trashed.length)} ${basename(path)}`);
      await rename(path, inTrash);
      trashed.push(path);
      return inTrash;
    },
  };
  return { root, context, trashed };
}

describe('建一个空文件', () => {
  test('建出来是空的，返回这一项；同名已存在回 CONFLICT，原来的内容还在', async () => {
    const { root, context } = await setup();
    const parent = join(root, 'home/work');
    const entry = await createFile({ parent, name: '笔记.md' }, context);
    expect(entry).toMatchObject({ name: '笔记.md', path: join(parent, '笔记.md'), kind: 'file' });
    expect(await readFile(join(parent, '笔记.md'), 'utf8')).toBe('');
    await writeFile(join(parent, '笔记.md'), '写了字');
    expect(await codeOf(createFile({ parent, name: '笔记.md' }, context))).toBe('CONFLICT');
    expect(await readFile(join(parent, '笔记.md'), 'utf8')).toBe('写了字');
  });

  test('带文字的按 UTF-8 写进去；重名时 keepBoth 换成「名字 2.md」，原来的不动（需求 0160）', async () => {
    const { root, context } = await setup();
    const parent = join(root, 'home/work');
    const text = '# 导出的对话\n\n你好';
    const first = await createFile({ parent, name: '对话.md', text }, context);
    expect(await readFile(first.path, 'utf8')).toBe(text);
    const second = await createFile(
      { parent, name: '对话.md', text: '第二份', onConflict: 'keepBoth' },
      context,
    );
    expect(second.name).toBe('对话 2.md');
    const third = await createFile(
      { parent, name: '对话.md', text: '第三份', onConflict: 'keepBoth' },
      context,
    );
    expect(third.name).toBe('对话 3.md');
    expect(await readFile(first.path, 'utf8')).toBe(text);
    expect(await codeOf(createFile({ parent, name: '对话.md', text: '覆盖？' }, context))).toBe(
      'CONFLICT',
    );
    expect(await readFile(first.path, 'utf8')).toBe(text);
  });

  test('名字不合法回 INVALID_INPUT；上一级不存在、是文件回 NOT_FOUND', async () => {
    const { root, context } = await setup();
    const parent = join(root, 'home/work');
    for (const name of ['', ' ', '.', '..', 'a/b', 'a\\b', 'a:b']) {
      expect(await codeOf(createFile({ parent, name }, context))).toBe('INVALID_INPUT');
    }
    const missing = createFile({ parent: join(root, 'nowhere'), name: 'a.md' }, context);
    expect(await codeOf(missing)).toBe('NOT_FOUND');
    await writeFile(join(parent, 'file'), '');
    const underFile = createFile({ parent: join(parent, 'file'), name: 'a.md' }, context);
    expect(await codeOf(underFile)).toBe('NOT_FOUND');
  });
});

describe('挪', () => {
  test('同一个目录里换名字就是改名；换目录就是挪过去，原处没有了', async () => {
    const { root, context } = await setup();
    const work = join(root, 'home/work');
    await writeFile(join(work, '草稿.md'), '内容');
    const renamed = await movePath(
      { source: join(work, '草稿.md'), parent: work, name: '定稿.md' },
      context,
    );
    expect(renamed).toMatchObject({ name: '定稿.md', path: join(work, '定稿.md') });
    expect(await readdir(work)).toEqual(['定稿.md']);
    await mkdir(join(work, 'done'));
    const moved = await movePath(
      { source: join(work, '定稿.md'), parent: join(work, 'done'), name: '定稿.md' },
      context,
    );
    expect(moved.path).toBe(join(work, 'done/定稿.md'));
    expect(await readFile(join(work, 'done/定稿.md'), 'utf8')).toBe('内容');
    expect(await exists(join(work, '定稿.md'))).toBe(false);
  });

  test('目标就是它自己：什么都不做，照常返回', async () => {
    const { root, context } = await setup();
    const work = join(root, 'home/work');
    await writeFile(join(work, 'a.md'), 'a');
    const same = await movePath(
      { source: join(work, 'a.md'), parent: work, name: 'a.md' },
      context,
    );
    expect(same.path).toBe(join(work, 'a.md'));
    expect(await readFile(join(work, 'a.md'), 'utf8')).toBe('a');
  });

  test('重名：不说怎么办回 CONFLICT、两边都不动；keepBoth 换个名字；replace 只剩挪过来的，原来的进废纸篓', async () => {
    const { root, context, trashed } = await setup();
    const work = join(root, 'home/work');
    await mkdir(join(work, 'box'));
    await writeFile(join(work, 'a.txt'), '新的');
    await writeFile(join(work, 'box/a.txt'), '原来的');
    const request = { source: join(work, 'a.txt'), parent: join(work, 'box'), name: 'a.txt' };
    expect(await codeOf(movePath(request, context))).toBe('CONFLICT');
    expect(await readFile(join(work, 'a.txt'), 'utf8')).toBe('新的');
    expect(await readFile(join(work, 'box/a.txt'), 'utf8')).toBe('原来的');

    const kept = await movePath({ ...request, onConflict: 'keepBoth' }, context);
    expect(kept.name).toBe('a 2.txt');
    expect((await readdir(join(work, 'box'))).toSorted()).toEqual(['a 2.txt', 'a.txt']);

    await writeFile(join(work, 'a.txt'), '更新的');
    const replaced = await movePath({ ...request, onConflict: 'replace' }, context);
    expect(replaced.name).toBe('a.txt');
    expect(await readFile(join(work, 'box/a.txt'), 'utf8')).toBe('更新的');
    expect(await exists(join(work, 'a.txt'))).toBe(false);
    expect(trashed).toEqual([join(work, 'box/a.txt')]);
    expect(await readFile(join(root, 'trash', '0 a.txt'), 'utf8')).toBe('原来的');
  });

  test('只换大小写的改名照常改：不分大小写的盘上目标「已经有了」，其实就是它自己', async () => {
    const { root, context } = await setup();
    const work = join(root, 'home/work');
    await writeFile(join(work, 'readme.md'), 'r');
    const renamed = await movePath(
      { source: join(work, 'readme.md'), parent: work, name: 'README.md' },
      context,
    );
    expect(renamed.name).toBe('README.md');
    expect(await readdir(work)).toEqual(['README.md']);
  });

  test('跨盘挪不了直接改名时，先拷过去再删原来的', async () => {
    const { root, context } = await setup();
    const work = join(root, 'home/work');
    await mkdir(join(work, 'box/inner'), { recursive: true });
    await writeFile(join(work, 'box/inner/a.md'), 'a');
    await mkdir(join(work, 'other-disk'));
    const crossDevice = Object.assign(new Error('cross-device link not permitted'), {
      code: 'EXDEV',
    });
    const acrossDisks: FileOperationContext = {
      ...context,
      fileSystem: { ...nodeFs, rename: () => Promise.reject(crossDevice) },
    };
    const moved = await movePath(
      { source: join(work, 'box'), parent: join(work, 'other-disk'), name: 'box' },
      acrossDisks,
    );
    expect(moved.path).toBe(join(work, 'other-disk/box'));
    expect(await readFile(join(work, 'other-disk/box/inner/a.md'), 'utf8')).toBe('a');
    expect(await exists(join(work, 'box'))).toBe(false);
  });

  test('来源不存在回 NOT_FOUND；把文件夹挪进它自己里面、动不许动的目录回 INVALID_INPUT', async () => {
    const { root, context } = await setup();
    const work = join(root, 'home/work');
    await mkdir(join(work, 'box/inner'), { recursive: true });
    const missing = movePath({ source: join(work, 'nope'), parent: work, name: 'x' }, context);
    expect(await codeOf(missing)).toBe('NOT_FOUND');
    const intoItself = movePath(
      { source: join(work, 'box'), parent: join(work, 'box/inner'), name: 'box' },
      context,
    );
    expect(await codeOf(intoItself)).toBe('INVALID_INPUT');
    for (const source of [join(root, 'home'), join(root, 'host'), root, '/']) {
      const moving = movePath({ source, parent: work, name: 'moved' }, context);
      expect(await codeOf(moving)).toBe('INVALID_INPUT');
    }
    expect(await exists(join(root, 'home/work/box/inner'))).toBe(true);
  });
});

describe('拷', () => {
  test('文件夹连里面的一起拷过去，原来的不动；符号链接照原样拷', async () => {
    const { root, context } = await setup();
    const work = join(root, 'home/work');
    await mkdir(join(work, 'src/deep'), { recursive: true });
    await writeFile(join(work, 'src/deep/a.md'), 'a');
    await symlink('deep/a.md', join(work, 'src/link'));
    await mkdir(join(work, 'backup'));
    const copied = await copyPath(
      { source: join(work, 'src'), parent: join(work, 'backup'), name: 'src' },
      context,
    );
    expect(copied).toMatchObject({ name: 'src', kind: 'dir', path: join(work, 'backup/src') });
    expect(await readFile(join(work, 'backup/src/deep/a.md'), 'utf8')).toBe('a');
    expect(await readlink(join(work, 'backup/src/link'))).toBe('deep/a.md');
    expect(await readFile(join(work, 'src/deep/a.md'), 'utf8')).toBe('a');
  });

  test('拷到同一个目录、换个名字：制作副本', async () => {
    const { root, context } = await setup();
    const work = join(root, 'home/work');
    await writeFile(join(work, 'a.md'), 'a');
    const copy = await copyPath(
      { source: join(work, 'a.md'), parent: work, name: 'a 副本.md' },
      context,
    );
    expect(copy.name).toBe('a 副本.md');
    expect((await readdir(work)).toSorted()).toEqual(['a 副本.md', 'a.md']);
  });

  test('重名：不说怎么办回 CONFLICT；keepBoth 往后排，文件夹的数字加在最后；replace 只剩新拷的，原来的进废纸篓', async () => {
    const { root, context, trashed } = await setup();
    const work = join(root, 'home/work');
    await mkdir(join(work, 'box'));
    await writeFile(join(work, 'a.txt'), '新的');
    await writeFile(join(work, 'box/a.txt'), '原来的');
    await writeFile(join(work, 'box/a 2.txt'), '占着 2');
    const request = { source: join(work, 'a.txt'), parent: join(work, 'box'), name: 'a.txt' };
    expect(await codeOf(copyPath(request, context))).toBe('CONFLICT');
    const kept = await copyPath({ ...request, onConflict: 'keepBoth' }, context);
    expect(kept.name).toBe('a 3.txt');
    const replaced = await copyPath({ ...request, onConflict: 'replace' }, context);
    expect(replaced.name).toBe('a.txt');
    expect(await readFile(join(work, 'box/a.txt'), 'utf8')).toBe('新的');
    expect(await readFile(join(work, 'a.txt'), 'utf8')).toBe('新的');
    expect(trashed).toEqual([join(work, 'box/a.txt')]);

    await mkdir(join(work, 'v1.0'));
    await mkdir(join(work, 'box/v1.0'));
    const folder = await copyPath(
      {
        source: join(work, 'v1.0'),
        parent: join(work, 'box'),
        name: 'v1.0',
        onConflict: 'keepBoth',
      },
      context,
    );
    expect(folder.name).toBe('v1.0 2');
  });

  test('把文件夹拷进它自己里面、用 replace 盖掉它自己回 INVALID_INPUT；来源不存在回 NOT_FOUND', async () => {
    const { root, context } = await setup();
    const work = join(root, 'home/work');
    await mkdir(join(work, 'box'));
    const intoItself = copyPath(
      { source: join(work, 'box'), parent: join(work, 'box'), name: 'box' },
      context,
    );
    expect(await codeOf(intoItself)).toBe('INVALID_INPUT');
    const ontoItself = copyPath(
      { source: join(work, 'box'), parent: work, name: 'box', onConflict: 'replace' },
      context,
    );
    expect(await codeOf(ontoItself)).toBe('INVALID_INPUT');
    expect(await exists(join(work, 'box'))).toBe(true);
    const missing = copyPath({ source: join(work, 'nope'), parent: work, name: 'x' }, context);
    expect(await codeOf(missing)).toBe('NOT_FOUND');
  });
});

describe('没有直接删（需求 0071）', () => {
  test('移不到废纸篓时替换不了：回那个错误，两边都不动', async () => {
    const { root, context } = await setup();
    const work = join(root, 'home/work');
    await mkdir(join(work, 'box'));
    await writeFile(join(work, 'a.txt'), '新的');
    await writeFile(join(work, 'box/a.txt'), '原来的');
    const noTrash: FileOperationContext = {
      ...context,
      moveToTrash: () =>
        Promise.reject(
          new RemoteError({ code: 'UNAVAILABLE', message: '这台电脑暂时不能移到废纸篓' }),
        ),
    };
    const request = { source: join(work, 'a.txt'), parent: join(work, 'box'), name: 'a.txt' };
    const replacing = movePath({ ...request, onConflict: 'replace' }, noTrash);
    expect(await codeOf(replacing)).toBe('UNAVAILABLE');
    expect(await readFile(join(work, 'a.txt'), 'utf8')).toBe('新的');
    expect(await readFile(join(work, 'box/a.txt'), 'utf8')).toBe('原来的');
  });
});
