import type { FsEntry } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { rowMenuOf } from './row-menu.ts';
import type { EntryRow } from './tree-rows.ts';

function rowOf(kind: FsEntry['kind']): EntryRow {
  const name = kind === 'dir' ? 'src' : 'index.ts';
  return {
    kind: 'entry',
    key: `/work/${name}`,
    depth: 0,
    parentIndex: -1,
    entry: { name, path: `/work/${name}`, kind, hidden: false, readable: true },
    isFolder: kind === 'dir',
    isExpanded: false,
    isLoading: false,
    hits: [],
  };
}

function idsOf(row: EntryRow, isSearching: boolean): string[] {
  return rowMenuOf(row, isSearching).map((entry) => (entry.kind === 'item' ? entry.id : '-'));
}

describe('行上的右键菜单', () => {
  test('文件：先打开，再新建，再在别处用它，最后改掉它本身；移到废纸篓是红字', () => {
    expect(idsOf(rowOf('file'), false)).toEqual([
      'open',
      'openInNewCard',
      '-',
      'newFile',
      'newFolder',
      '-',
      'reveal',
      'copyPath',
      '-',
      'rename',
      'trash',
    ]);
    expect(rowMenuOf(rowOf('file'), false).at(-1)).toMatchObject({ isDanger: true });
  });

  test('文件夹没有打开那一组；搜着时没有新建那一组', () => {
    expect(idsOf(rowOf('dir'), true)).toEqual(['reveal', 'copyPath', '-', 'rename', 'trash']);
  });
});
