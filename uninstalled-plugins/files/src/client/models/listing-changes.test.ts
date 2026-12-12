import type { FsEntry } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { failedListing, withPage, withRemoval, withUpsert } from './listing-changes.ts';

function entry(name: string, kind: FsEntry['kind'] = 'file'): FsEntry {
  return { name, path: `/w/${name}`, kind, hidden: false, readable: true };
}

function names(entries: readonly FsEntry[]): string[] {
  return entries.map((each) => each.name);
}

describe('读到的东西怎么变', () => {
  test('一页一页接上：不是最后一页时是 partial，最后一页 ready；.git 这些去掉', () => {
    const first = withPage([], { entries: [entry('a'), entry('.git', 'dir')], isLast: false });
    expect(first).toMatchObject({ phase: 'partial', isStale: false, failure: null });
    const second = withPage(first.entries, { entries: [entry('b')], isLast: true });
    expect(second.phase).toBe('ready');
    expect(names(second.entries)).toEqual(['a', 'b']);
  });

  test('盘上新加的按排序插进去：文件夹在前，名字按自然顺序、不分大小写', () => {
    const listing = withPage([], {
      entries: [entry('src', 'dir'), entry('file2.txt'), entry('file10.txt')],
      isLast: true,
    });
    const withFolder = withUpsert(listing, entry('Docs', 'dir'));
    expect(names(withFolder.entries)).toEqual(['Docs', 'src', 'file2.txt', 'file10.txt']);
    const withFile = withUpsert(withFolder, entry('file3.txt'));
    expect(names(withFile.entries)).toEqual([
      'Docs',
      'src',
      'file2.txt',
      'file3.txt',
      'file10.txt',
    ]);
    const atEnd = withUpsert(withFile, entry('zeta.md'));
    expect(names(atEnd.entries).at(-1)).toBe('zeta.md');
  });

  test('已经有的换成新的、位置照排序；不显示的不加；删了的拿掉', () => {
    const listing = withPage([], { entries: [entry('a.md'), entry('b.md')], isLast: true });
    const changed = withUpsert(listing, { ...entry('a.md'), size: 9 });
    expect(changed.entries[0]).toMatchObject({ name: 'a.md', size: 9 });
    expect(changed.entries).toHaveLength(2);
    expect(withUpsert(listing, entry('.DS_Store'))).toBe(listing);
    expect(names(withRemoval(listing, '/w/a.md').entries)).toEqual(['b.md']);
    expect(withRemoval(listing, '/w/none')).toBe(listing);
  });

  test('读失败没有项，记着原因', () => {
    expect(failedListing('timeout')).toEqual({
      entries: [],
      phase: 'failed',
      failure: 'timeout',
      isStale: false,
    });
  });
});
