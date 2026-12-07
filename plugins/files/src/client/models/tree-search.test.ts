import type { FsFoundItem } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { searchRowsOf, typeToFindIndex } from './tree-search.ts';

const ROOT = '/w/app';

function found(relative: string, kind: 'file' | 'dir', hits: number[]): FsFoundItem {
  const parts = relative.split('/');
  const segments = parts.map((label, index) => ({
    label,
    path: `${ROOT}/${parts.slice(0, index + 1).join('/')}`,
  }));
  return { path: `${ROOT}/${relative}`, kind, segments, hits };
}

describe('搜索结果拼成的行', () => {
  test('对上的项和它们的上级，文件夹在前、按名字排，有子项的全展开；命中的字只标在对上的项上', () => {
    const rows = searchRowsOf([
      found('src/tree/tree-rows.ts', 'file', [0, 1, 2, 3]),
      found('docs/tree.md', 'file', [0, 1, 2, 3]),
      found('src/tree', 'dir', [0, 1, 2, 3]),
      found('tree.ts', 'file', [0, 1, 2, 3]),
    ]);
    expect(rows.map((row) => [row.key.slice(ROOT.length + 1), row.depth, row.parentIndex])).toEqual(
      [
        ['docs', 0, -1],
        ['docs/tree.md', 1, 0],
        ['src', 0, -1],
        ['src/tree', 1, 2],
        ['src/tree/tree-rows.ts', 2, 3],
        ['tree.ts', 0, -1],
      ],
    );
    expect(rows[0]).toMatchObject({ isFolder: true, isExpanded: true, hits: [] });
    expect(rows[3]).toMatchObject({ isFolder: true, isExpanded: true, hits: [0, 1, 2, 3] });
    expect(rows[4]).toMatchObject({
      isFolder: false,
      entry: { name: 'tree-rows.ts', kind: 'file' },
    });
  });

  test('只对上了一个文件夹自己时它不展开', () => {
    const [only] = searchRowsOf([found('fixtures', 'dir', [0])]);
    expect(only).toMatchObject({ isFolder: true, isExpanded: false });
  });
});

describe('打字定位', () => {
  const rows = searchRowsOf([
    found('readme.md', 'file', []),
    found('Release.txt', 'file', []),
    found('src/main.ts', 'file', []),
  ]);
  // 行：src、src/main.ts、readme.md、Release.txt

  test('从键盘停着的那一行往下找名字开头对上的，不分大小写，到底了从头接着', () => {
    expect(typeToFindIndex(rows, { typed: 're', start: 0 })).toBe(2);
    expect(typeToFindIndex(rows, { typed: 're', start: 3 })).toBe(3);
    expect(typeToFindIndex(rows, { typed: 'SR', start: 2 })).toBe(0);
  });

  test('开头都对不上时找名字里含这段字的；都没有是 -1', () => {
    expect(typeToFindIndex(rows, { typed: 'ain', start: 0 })).toBe(1);
    expect(typeToFindIndex(rows, { typed: 'zzz', start: 0 })).toBe(-1);
    expect(typeToFindIndex([], { typed: 'a', start: 0 })).toBe(-1);
  });
});
