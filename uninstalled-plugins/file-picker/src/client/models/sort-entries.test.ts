import { describe, expect, test } from 'vitest';
import { createListingSorter, type ListingView, type SortKey } from './sort-entries.ts';

/** 测试里的一项：名字以 `/` 结尾的是文件夹，带 `.` 开头的是隐藏的。 */
interface FakeEntry {
  readonly name: string;
  readonly size?: number;
  readonly modifiedAt?: number;
  readonly kindLabel?: string;
}

const FILE_KIND = '文稿';
const FOLDER_KIND = '文件夹';
const BY_NAME: ListingView = { order: { by: 'name', dir: 'asc' }, shouldShowHidden: true };

function keyOf(entry: FakeEntry): SortKey {
  const isFolder = entry.name.endsWith('/');
  return {
    name: isFolder ? entry.name.slice(0, -1) : entry.name,
    isFolder,
    isHidden: entry.name.startsWith('.'),
    kindLabel: entry.kindLabel ?? (isFolder ? FOLDER_KIND : FILE_KIND),
    ...(entry.size === undefined ? {} : { size: entry.size }),
    ...(entry.modifiedAt === undefined ? {} : { modifiedAt: entry.modifiedAt }),
  };
}

function namesOf(entries: readonly FakeEntry[]): string[] {
  return entries.map((entry) => entry.name);
}

function sortNames(entries: readonly FakeEntry[], view: ListingView): string[] {
  return namesOf(createListingSorter(keyOf)(entries, view));
}

describe('文件夹在前', () => {
  const entries = [{ name: 'b.txt' }, { name: 'z/' }, { name: 'a.txt' }, { name: 'c/' }];

  test('升序时文件夹在前，各自按名称排', () => {
    expect(sortNames(entries, BY_NAME)).toEqual(['c/', 'z/', 'a.txt', 'b.txt']);
  });

  test('降序时文件夹照样在前，各自倒过来', () => {
    const view: ListingView = { order: { by: 'name', dir: 'desc' }, shouldShowHidden: true };
    expect(sortNames(entries, view)).toEqual(['z/', 'c/', 'b.txt', 'a.txt']);
  });
});

describe('按名称', () => {
  test('数字按数值比，file2 在 file10 前面', () => {
    const entries = [{ name: 'file10' }, { name: 'file2' }, { name: 'file1' }];
    expect(sortNames(entries, BY_NAME)).toEqual(['file1', 'file2', 'file10']);
  });

  test('不分大小写', () => {
    const entries = [{ name: 'beta' }, { name: 'Alpha' }, { name: 'alpine' }];
    expect(sortNames(entries, BY_NAME)).toEqual(['Alpha', 'alpine', 'beta']);
  });

  test('同一个名字的 NFC、NFD 两种写法排在一起', () => {
    const composed = 'caf\u00e9';
    const decomposed = 'cafe\u0301';
    const entries = [{ name: composed }, { name: 'cafeteria' }, { name: decomposed }];
    const sorted = sortNames(entries, BY_NAME);
    expect(Math.abs(sorted.indexOf(composed) - sorted.indexOf(decomposed))).toBe(1);
  });
});

describe('按修改日期、大小', () => {
  const entries = [
    { name: 'old', modifiedAt: 100, size: 30 },
    { name: 'unknown' },
    { name: 'new', modifiedAt: 300, size: 10 },
    { name: 'same-a', modifiedAt: 200, size: 20 },
    { name: 'same-b', modifiedAt: 200, size: 20 },
  ];

  test('按修改日期升序，还没读到的排最后，一样的按名称', () => {
    const view: ListingView = { order: { by: 'mtime', dir: 'asc' }, shouldShowHidden: true };
    expect(sortNames(entries, view)).toEqual(['old', 'same-a', 'same-b', 'new', 'unknown']);
  });

  test('按修改日期降序，还没读到的照样排最后，一样的照样按名称升序', () => {
    const view: ListingView = { order: { by: 'mtime', dir: 'desc' }, shouldShowHidden: true };
    expect(sortNames(entries, view)).toEqual(['new', 'same-a', 'same-b', 'old', 'unknown']);
  });

  test('按大小降序', () => {
    const view: ListingView = { order: { by: 'size', dir: 'desc' }, shouldShowHidden: true };
    expect(sortNames(entries, view)).toEqual(['old', 'same-a', 'same-b', 'new', 'unknown']);
  });
});

describe('按种类', () => {
  test('按调用方给的种类名排，种类一样按名称升序', () => {
    const entries = [
      { name: 'b.png', kindLabel: 'PNG 图像' },
      { name: 'a.md', kindLabel: 'Markdown 文本' },
      { name: 'a.png', kindLabel: 'PNG 图像' },
    ];
    const view: ListingView = { order: { by: 'kind', dir: 'asc' }, shouldShowHidden: true };
    expect(sortNames(entries, view)).toEqual(['a.md', 'a.png', 'b.png']);
  });

  test('降序时种类倒过来，种类一样照样按名称升序', () => {
    const entries = [
      { name: 'b.png', kindLabel: 'PNG 图像' },
      { name: 'a.md', kindLabel: 'Markdown 文本' },
      { name: 'a.png', kindLabel: 'PNG 图像' },
    ];
    const view: ListingView = { order: { by: 'kind', dir: 'desc' }, shouldShowHidden: true };
    expect(sortNames(entries, view)).toEqual(['a.png', 'b.png', 'a.md']);
  });
});

describe('隐藏文件和缓存', () => {
  const entries = [{ name: '.zshrc' }, { name: 'notes' }, { name: '.config/' }];

  test('不显示隐藏文件时去掉它们', () => {
    const view: ListingView = { ...BY_NAME, shouldShowHidden: false };
    expect(sortNames(entries, view)).toEqual(['notes']);
  });

  test('同一份目录、同样的设置只排一次', () => {
    let keyCalls = 0;
    const sorter = createListingSorter((entry: FakeEntry) => {
      keyCalls += 1;
      return keyOf(entry);
    });
    const first = sorter(entries, BY_NAME);
    const callsAfterFirst = keyCalls;
    const second = sorter(entries, BY_NAME);
    expect(second).toBe(first);
    expect(keyCalls).toBe(callsAfterFirst);
  });

  test('换了排序或隐藏设置重排', () => {
    const sorter = createListingSorter(keyOf);
    const byName = sorter(entries, BY_NAME);
    const withoutHidden = sorter(entries, { ...BY_NAME, shouldShowHidden: false });
    const descending = sorter(entries, { ...BY_NAME, order: { by: 'name', dir: 'desc' } });
    expect(namesOf(byName)).toEqual(['.config/', '.zshrc', 'notes']);
    expect(namesOf(withoutHidden)).toEqual(['notes']);
    expect(namesOf(descending)).toEqual(['.config/', 'notes', '.zshrc']);
  });
});
