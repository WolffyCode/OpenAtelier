import { describe, expect, test } from 'vitest';
import {
  blankMenu,
  itemMenu,
  NEW_ITEM_KINDS,
  type PickerMenuAction,
  type PickerMenuEntry,
} from './picker-menu.ts';

type Item = Extract<PickerMenuEntry, { readonly kind: 'item' }>;

const BLANK = {
  canPaste: false,
  isLocalHost: true,
  view: 'list',
  order: { by: 'name', dir: 'asc' },
  shouldShowHidden: false,
} as const;

function itemsOf(entries: readonly PickerMenuEntry[]): Item[] {
  return entries.flatMap((entry) => {
    if (entry.kind === 'separator') {
      return [];
    }
    return entry.kind === 'group' ? itemsOf(entry.entries) : [entry];
  });
}

function kindsOf(entries: readonly PickerMenuEntry[]): string[] {
  return entries.map((entry) => {
    if (entry.kind === 'separator') {
      return '|';
    }
    return entry.kind === 'group' ? `${entry.group} ▸` : entry.action.kind;
  });
}

function find(entries: readonly PickerMenuEntry[], action: PickerMenuAction): Item | undefined {
  const wanted = JSON.stringify(action);
  return itemsOf(entries).find((item) => JSON.stringify(item.action) === wanted);
}

describe('一项上的菜单', () => {
  test('打开｜新建｜重命名、制作副本｜剪切、拷贝、粘贴、拷贝路径｜在访达中显示｜移到废纸篓、立即删除', () => {
    const menu = itemMenu({ selectedCount: 1, canPaste: true, isLocalHost: true });
    expect(kindsOf(menu).join(' ')).toBe(
      'open | new ▸ | rename duplicate | cut copy paste copyPath | reveal | trash remove',
    );
    expect(find(menu, { kind: 'remove' })?.isDanger).toBe(true);
    expect(itemsOf(menu).filter((item) => item.isDisabled === true)).toEqual([]);
  });

  test('带快捷键的项写着是哪一条快捷键', () => {
    const menu = itemMenu({ selectedCount: 1, canPaste: true, isLocalHost: true });
    expect(find(menu, { kind: 'open' })?.shortcutId).toBe('open');
    expect(find(menu, { kind: 'trash' })?.shortcutId).toBe('trash');
    expect(find(menu, { kind: 'new', item: 'folder' })?.shortcutId).toBe('newFolder');
    expect(find(menu, { kind: 'rename' })?.shortcutId).toBeUndefined();
  });

  test('新建里是文件夹和常用的几种文件', () => {
    expect(NEW_ITEM_KINDS.map((kind) => kind.id)).toEqual([
      'folder',
      'txt',
      'md',
      'js',
      'ts',
      'json',
      'py',
      'html',
      'css',
      'sh',
    ]);
  });

  test('连的是远程后台时没有「在访达中显示」；剪贴板空着时「粘贴」点不了', () => {
    const menu = itemMenu({ selectedCount: 1, canPaste: false, isLocalHost: false });
    expect(find(menu, { kind: 'reveal' })).toBeUndefined();
    expect(find(menu, { kind: 'paste' })?.isDisabled).toBe(true);
    expect(kindsOf(menu)).not.toContain('reveal');
  });

  test('选了几项时打开、重命名、拷贝路径、在访达中显示点不了', () => {
    const menu = itemMenu({ selectedCount: 3, canPaste: true, isLocalHost: true });
    const disabled = itemsOf(menu).filter((item) => item.isDisabled === true);
    expect(disabled.map((item) => item.action.kind)).toEqual([
      'open',
      'rename',
      'copyPath',
      'reveal',
    ]);
  });
});

describe('空白处的菜单', () => {
  test('新建、粘贴｜查看方式、排序方式、显示隐藏文件｜拷贝当前目录路径、在访达中打开', () => {
    expect(kindsOf(blankMenu(BLANK)).join(' ')).toBe(
      'new ▸ paste | view ▸ sort ▸ toggleHidden | copyDirectoryPath revealDirectory',
    );
  });

  test('当前的看法、排序的列和方向、显示隐藏文件打着勾', () => {
    const menu = blankMenu({
      ...BLANK,
      view: 'icons',
      order: { by: 'size', dir: 'desc' },
      shouldShowHidden: true,
    });
    const checked = itemsOf(menu).filter((item) => item.isChecked === true);
    expect(checked.map((item) => item.action)).toEqual([
      { kind: 'setView', view: 'icons' },
      { kind: 'sortBy', by: 'size' },
      { kind: 'sortDirection', dir: 'desc' },
      { kind: 'toggleHidden' },
    ]);
  });

  test('连的是远程后台时没有「在访达中打开」', () => {
    const menu = blankMenu({ ...BLANK, isLocalHost: false });
    expect(find(menu, { kind: 'revealDirectory' })).toBeUndefined();
    expect(kindsOf(menu).at(-1)).toBe('copyDirectoryPath');
  });
});
