import type { FsEntry } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { withPage } from './listing-changes.ts';
import { ancestorIndexes, flattenRows, type Listing } from './tree-rows.ts';

const ROOT = '/work/app';

function entry(name: string, kind: FsEntry['kind'] = 'file', parent = ROOT): FsEntry {
  return { name, path: `${parent}/${name}`, kind, hidden: name.startsWith('.'), readable: true };
}

function ready(entries: readonly FsEntry[]): Listing {
  return withPage([], { entries, isLast: true });
}

const SRC = `${ROOT}/src`;
const LISTINGS = new Map<string, Listing>([
  [ROOT, ready([entry('src', 'dir'), entry('docs', 'dir'), entry('README.md')])],
  [SRC, ready([entry('lib', 'dir', SRC), entry('index.ts', 'file', SRC)])],
  [`${SRC}/lib`, ready([entry('a.ts', 'file', `${SRC}/lib`)])],
]);

describe('拍平看得见的行', () => {
  test('只走展开着的文件夹，子项缩一层，记着上级那一行在哪', () => {
    const rows = flattenRows(ROOT, LISTINGS, new Set([SRC]));
    expect(rows.map((row) => [row.key.slice(ROOT.length), row.depth, row.parentIndex])).toEqual([
      ['/src', 0, -1],
      ['/src/lib', 1, 0],
      ['/src/index.ts', 1, 0],
      ['/docs', 0, -1],
      ['/README.md', 0, -1],
    ]);
    expect(rows[0]).toMatchObject({ isFolder: true, isExpanded: true, isLoading: false });
    expect(rows[1]).toMatchObject({ isFolder: true, isExpanded: false });
  });

  test('上级收起时，下面展开着的也看不见；再展开上级又出来', () => {
    const expanded = new Set([`${SRC}/lib`]);
    expect(flattenRows(ROOT, LISTINGS, expanded).map((row) => row.key)).not.toContain(
      `${SRC}/lib/a.ts`,
    );
    expanded.add(SRC);
    expect(flattenRows(ROOT, LISTINGS, expanded).map((row) => row.key)).toContain(
      `${SRC}/lib/a.ts`,
    );
  });

  test('展开着但还没读到的文件夹标「在读」；读失败的下面一行写原因', () => {
    const listings = new Map(LISTINGS);
    listings.set(`${ROOT}/docs`, {
      entries: [],
      phase: 'failed',
      failure: 'permission',
      isStale: false,
    });
    const loading = flattenRows(ROOT, listings, new Set([`${SRC}/lib`, SRC, `${ROOT}/docs`]));
    const docs = loading.findIndex((row) => row.key === `${ROOT}/docs`);
    expect(loading[docs + 1]).toMatchObject({ kind: 'failure', failure: 'permission', depth: 1 });
    const unread = new Map(LISTINGS);
    unread.delete(`${SRC}/lib`);
    const rows = flattenRows(ROOT, unread, new Set([SRC, `${SRC}/lib`]));
    expect(rows.find((row) => row.key === `${SRC}/lib`)).toMatchObject({ isLoading: true });
  });

  test('.git、.DS_Store 这些不显示，别的点开头的照样显示', () => {
    const listing = ready([entry('.git', 'dir'), entry('.DS_Store'), entry('.env'), entry('a.ts')]);
    const rows = flattenRows(ROOT, new Map([[ROOT, listing]]), new Set());
    expect(rows.map((row) => row.key.slice(ROOT.length + 1))).toEqual(['.env', 'a.ts']);
  });

  test('一行的各级上级从外到里', () => {
    const rows = flattenRows(ROOT, LISTINGS, new Set([SRC, `${SRC}/lib`]));
    const deepest = rows.findIndex((row) => row.key === `${SRC}/lib/a.ts`);
    expect(ancestorIndexes(rows, deepest).map((index) => rows[index]?.key)).toEqual([
      SRC,
      `${SRC}/lib`,
    ]);
    expect(ancestorIndexes(rows, 0)).toEqual([]);
  });
});
