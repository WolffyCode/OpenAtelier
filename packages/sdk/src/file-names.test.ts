import { describe, expect, test } from 'vitest';
import { checkEntryName, copyName, spareName, stemLength } from './file-names.ts';

const FOLDER = '未命名文件夹';
const COPY_WORD = '副本';

describe('没人用的名字', () => {
  test('没重名就用原来的名字', () => {
    expect(spareName(FOLDER, { isFolder: true, existingNames: ['codex', 'liwa'] })).toBe(FOLDER);
  });

  test('重名就往后加数字，从 2 开始', () => {
    expect(spareName(FOLDER, { isFolder: true, existingNames: [FOLDER] })).toBe(`${FOLDER} 2`);
    expect(
      spareName(FOLDER, { isFolder: true, existingNames: [FOLDER, `${FOLDER} 2`, `${FOLDER} 3`] }),
    ).toBe(`${FOLDER} 4`);
  });

  test('文件的数字加在扩展名前面；文件夹名字里的点不算扩展名', () => {
    expect(spareName('未命名.md', { isFolder: false, existingNames: ['未命名.md'] })).toBe(
      '未命名 2.md',
    );
    expect(spareName('v1.2', { isFolder: true, existingNames: ['v1.2'] })).toBe('v1.2 2');
  });
});

describe('副本的名字', () => {
  test('名字后面加「副本」，文件加在扩展名前面', () => {
    const naming = { isFolder: false, existingNames: ['notes.md'], copyWord: COPY_WORD };
    expect(copyName('notes.md', naming)).toBe('notes 副本.md');
    expect(copyName('liwa', { ...naming, isFolder: true })).toBe('liwa 副本');
  });

  test('「名字 副本」也有了就接着加数字', () => {
    const existingNames = ['notes.md', 'notes 副本.md', 'notes 副本 2.md'];
    expect(copyName('notes.md', { isFolder: false, existingNames, copyWord: COPY_WORD })).toBe(
      'notes 副本 3.md',
    );
  });
});

describe('改名时选中哪一段', () => {
  test('文件选扩展名以前的部分，文件夹全选', () => {
    expect(stemLength('notes.md', false)).toBe('notes'.length);
    expect(stemLength('archive.tar.gz', false)).toBe('archive.tar'.length);
    expect(stemLength('v1.2', true)).toBe('v1.2'.length);
  });

  test('点开头的、没有扩展名的全选', () => {
    expect(stemLength('.env', false)).toBe('.env'.length);
    expect(stemLength('Makefile', false)).toBe('Makefile'.length);
  });
});

describe('检查名字', () => {
  const existing = ['codex', 'café'];

  test('去掉首尾空白后交出去', () => {
    expect(checkEntryName('  liwa  ', existing)).toEqual({ kind: 'ok', name: 'liwa' });
  });

  test('空的、只有空白的不行', () => {
    expect(checkEntryName('', existing)).toEqual({ kind: 'empty' });
    expect(checkEntryName('   ', existing)).toEqual({ kind: 'empty' });
  });

  test('带 / \\ : 的不行', () => {
    expect(checkEntryName('a/b', existing)).toEqual({ kind: 'invalid-character' });
    expect(checkEntryName('a\\b', existing)).toEqual({ kind: 'invalid-character' });
    expect(checkEntryName('a:b', existing)).toEqual({ kind: 'invalid-character' });
  });

  test('跟已有的同名不行，两种 Unicode 写法算同一个名字', () => {
    expect(checkEntryName('codex', existing)).toEqual({ kind: 'taken' });
    expect(checkEntryName('café', existing)).toEqual({ kind: 'taken' });
  });

  test('大小写不同的交给后台判', () => {
    expect(checkEntryName('Codex', existing)).toEqual({ kind: 'ok', name: 'Codex' });
  });
});
