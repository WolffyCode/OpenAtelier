import type { FsEntry } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { withPage } from './listing-changes.ts';
import { flattenRows, type Listing } from './tree-rows.ts';
import {
  MAX_STICKY_ROWS,
  ROW_HEIGHT,
  rowsInView,
  scrollTopToReveal,
  stickyRows,
} from './visible-range.ts';

function folderOf(path: string, children: readonly string[]): [string, Listing] {
  const entries: FsEntry[] = children.map((name) => ({
    name,
    path: `${path}/${name}`,
    kind: name.startsWith('d') ? 'dir' : 'file',
    hidden: false,
    readable: true,
  }));
  return [path, withPage([], { entries, isLast: true })];
}

const FILES = Array.from({ length: 30 }, (_unused, index) => `f${String(index)}`);

describe('画哪几行', () => {
  test('按滚动位置算出看得见的行，上下多画几行；总高度是行数乘行高', () => {
    const range = rowsInView(1000, { scrollTop: ROW_HEIGHT * 100, height: ROW_HEIGHT * 10 });
    expect(range.first).toBeLessThan(100);
    expect(range.end).toBeGreaterThan(110);
    expect(range.end - range.first).toBeLessThan(40);
    expect(range.totalHeight).toBe(1000 * ROW_HEIGHT);
    expect(rowsInView(5, { scrollTop: 0, height: 500 })).toMatchObject({ first: 0, end: 5 });
  });

  test('滚进视野：看得见不动，在上面贴顶（让出贴在顶上的几层），在下面贴底', () => {
    const viewport = { scrollTop: ROW_HEIGHT * 10, height: ROW_HEIGHT * 10, stickyCount: 2 };
    expect(scrollTopToReveal(15, viewport)).toBe(viewport.scrollTop);
    expect(scrollTopToReveal(5, viewport)).toBe(ROW_HEIGHT * 3);
    expect(scrollTopToReveal(30, viewport)).toBe(ROW_HEIGHT * 21);
    expect(scrollTopToReveal(10, viewport)).toBe(ROW_HEIGHT * 8);
  });
});

describe('贴在顶上的上级文件夹', () => {
  test('滚进一个展开的文件夹里面时，它（和它的上级）贴在顶上；在最上面时没有', () => {
    const listings = new Map([
      folderOf('/r', ['d1', 'x']),
      folderOf('/r/d1', ['d2', ...FILES]),
      folderOf('/r/d1/d2', FILES),
    ]);
    const rows = flattenRows('/r', listings, new Set(['/r/d1', '/r/d1/d2']));
    expect(stickyRows(rows, 0)).toEqual([]);
    const insideDeep = stickyRows(rows, ROW_HEIGHT * 5);
    expect(insideDeep.map((index) => rows[index]?.key)).toEqual(['/r/d1', '/r/d1/d2']);
    const pastDeep = stickyRows(rows, ROW_HEIGHT * 40);
    expect(pastDeep.map((index) => rows[index]?.key)).toEqual(['/r/d1']);
  });

  test('超过 5 层时只留最里面的 5 层', () => {
    const depth = MAX_STICKY_ROWS + 2;
    const paths = Array.from({ length: depth }, (_unused, level) =>
      ['/r', ...Array.from({ length: level }, () => 'd')].join('/'),
    );
    const listings = new Map(
      paths.map((path, level) => folderOf(path, level === depth - 1 ? FILES : ['d'])),
    );
    const rows = flattenRows('/r', listings, new Set(paths));
    const sticky = stickyRows(rows, ROW_HEIGHT * (depth + 3));
    expect(sticky).toHaveLength(MAX_STICKY_ROWS);
    expect(rows[sticky.at(-1) ?? -1]?.depth).toBe(depth - 2);
  });
});
