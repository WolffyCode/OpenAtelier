import { describe, expect, test } from 'vitest';
import { checkFolderName, defaultFolderName } from './new-folder-name.ts';

const BASE = '未命名文件夹';

describe('默认名字', () => {
  test('没重名就用调用方给的名字', () => {
    expect(defaultFolderName(BASE, ['codex', 'liwa'])).toBe(BASE);
  });

  test('重名就往后加数字，从 2 开始', () => {
    expect(defaultFolderName(BASE, [BASE])).toBe(`${BASE} 2`);
    expect(defaultFolderName(BASE, [BASE, `${BASE} 2`, `${BASE} 3`])).toBe(`${BASE} 4`);
  });
});

describe('检查名字', () => {
  const existing = ['codex', 'caf\u00e9'];

  test('去掉首尾空白后交出去', () => {
    expect(checkFolderName('  新项目 ', existing)).toEqual({ kind: 'ok', name: '新项目' });
  });

  test('空的不行', () => {
    expect(checkFolderName('   ', existing)).toEqual({ kind: 'empty' });
  });

  test.each(['a/b', 'a\\b', 'a:b'])('%s 带了不能用的字', (name) => {
    expect(checkFolderName(name, existing)).toEqual({ kind: 'invalid-character' });
  });

  test('跟已有的同名不行，NFC、NFD 两种写法算同名', () => {
    expect(checkFolderName('codex', existing)).toEqual({ kind: 'taken' });
    expect(checkFolderName('cafe\u0301', existing)).toEqual({ kind: 'taken' });
  });

  test('只是大小写不同的交给后台判断', () => {
    expect(checkFolderName('Codex', existing)).toEqual({ kind: 'ok', name: 'Codex' });
  });
});
