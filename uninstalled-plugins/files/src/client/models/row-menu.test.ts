import type { FsEntry } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { rowMenuOf } from './row-menu.ts';
import type { EntryRow } from './tree-rows.ts';

const IN_TREE = { isSearching: false, hasClipboard: true };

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

function idsOf(row: EntryRow, context = IN_TREE): string[] {
  return rowMenuOf(row, context).map((entry) => (entry.kind === 'item' ? entry.id : '-'));
}

describe('行上的右键菜单', () => {
  test('文件：打开｜新建｜剪切拷贝粘贴｜在别处用它｜改掉它本身；移到废纸篓是红字', () => {
    expect(idsOf(rowOf('file'))).toEqual([
      'open',
      'openInNewCard',
      '-',
      'newFile',
      'newFolder',
      '-',
      'cut',
      'copy',
      'paste',
      '-',
      'reveal',
      'copyPath',
      'copyRelativePath',
      '-',
      'rename',
      'trash',
    ]);
    expect(rowMenuOf(rowOf('file'), IN_TREE).at(-1)).toMatchObject({ isDanger: true });
  });

  test('文件夹没有打开那一组；搜着时没有新建和粘贴', () => {
    expect(idsOf(rowOf('dir'), { isSearching: true, hasClipboard: true })).toEqual([
      'cut',
      'copy',
      '-',
      'reveal',
      'copyPath',
      'copyRelativePath',
      '-',
      'rename',
      'trash',
    ]);
  });

  test('剪贴板空着时粘贴灰着', () => {
    const entries = rowMenuOf(rowOf('dir'), { isSearching: false, hasClipboard: false });
    expect(entries.find((entry) => entry.kind === 'item' && entry.id === 'paste')).toMatchObject({
      isDisabled: true,
    });
  });
});
