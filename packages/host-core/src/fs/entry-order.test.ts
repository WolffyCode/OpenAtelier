import { describe, expect, test } from 'vitest';
import {
  compareEntries,
  extensionOf,
  sortKeyOf,
  type EntryOrder,
  type SortableEntry,
} from './entry-order.ts';

function entry(name: string, extra: Partial<SortableEntry> = {}): SortableEntry {
  return {
    name,
    sortKey: sortKeyOf(name),
    extension: extensionOf(name),
    isFolder: false,
    ...extra,
  };
}

function sortNames(entries: SortableEntry[], order: EntryOrder): string[] {
  return entries
    .toSorted((left, right) => compareEntries(order, left, right))
    .map((item) => item.name);
}

describe('名字排序', () => {
  test('不分大小写；数字按数值比；数字排在字母前面', () => {
    const names = ['file10.txt', 'File2.txt', 'file1.txt', 'abc', 'Zeta', '9 lives'];
    expect(
      sortNames(
        names.map((name) => entry(name)),
        { by: 'name', dir: 'asc' },
      ),
    ).toEqual(['9 lives', 'abc', 'file1.txt', 'File2.txt', 'file10.txt', 'Zeta']);
  });

  test('前导零不影响大小；排序键一样时按原名，次序唯一', () => {
    const names = ['v007', 'v7', 'V7', 'v10'];
    expect(
      sortNames(
        names.map((name) => entry(name)),
        { by: 'name', dir: 'asc' },
      ),
    ).toEqual(['V7', 'v007', 'v7', 'v10']);
  });

  test('比较前做 NFC 规范化：分解形式和组合形式的同一个名字排在一起', () => {
    const decomposed = 'café';
    const composed = 'café';
    expect(sortKeyOf(decomposed)).toBe(sortKeyOf(composed));
  });

  test('很长的数字串也按数值比', () => {
    const longer = `n${'1'.repeat(30)}`;
    const shorter = `n${'9'.repeat(29)}`;
    expect(sortNames([entry(longer), entry(shorter)], { by: 'name', dir: 'asc' })).toEqual([
      shorter,
      longer,
    ]);
  });

  test('降序反过来，文件夹仍然在前面', () => {
    const entries = [
      entry('b'),
      entry('a'),
      entry('z-folder', { isFolder: true }),
      entry('a-folder', { isFolder: true }),
    ];
    expect(sortNames(entries, { by: 'name', dir: 'desc' })).toEqual([
      'z-folder',
      'a-folder',
      'b',
      'a',
    ]);
  });
});

describe('别的排序', () => {
  test('按修改时间、大小：主键相同按名字升序；没有值的排在最前（升序）', () => {
    const entries = [
      entry('b', { mtimeMs: 20, size: 5 }),
      entry('a', { mtimeMs: 20, size: 1 }),
      entry('c', { mtimeMs: 10, size: 9 }),
      entry('d'),
    ];
    expect(sortNames(entries, { by: 'mtime', dir: 'asc' })).toEqual(['d', 'c', 'a', 'b']);
    expect(sortNames(entries, { by: 'mtime', dir: 'desc' })).toEqual(['a', 'b', 'c', 'd']);
    expect(sortNames(entries, { by: 'size', dir: 'desc' })).toEqual(['c', 'b', 'a', 'd']);
  });

  test('按种类：按扩展名，再按名字；文件夹在前', () => {
    const entries = [
      entry('b.txt'),
      entry('a.txt'),
      entry('z.md'),
      entry('README'),
      entry('src', { isFolder: true }),
    ];
    expect(sortNames(entries, { by: 'kind', dir: 'asc' })).toEqual([
      'src',
      'README',
      'z.md',
      'a.txt',
      'b.txt',
    ]);
  });
});

describe('扩展名', () => {
  test('小写、不带点；点开头的名字和没有扩展名的是空串', () => {
    expect(extensionOf('Photo.JPG')).toBe('jpg');
    expect(extensionOf('archive.tar.gz')).toBe('gz');
    expect(extensionOf('.bashrc')).toBe('');
    expect(extensionOf('Makefile')).toBe('');
    expect(extensionOf('trailing.')).toBe('');
  });
});
