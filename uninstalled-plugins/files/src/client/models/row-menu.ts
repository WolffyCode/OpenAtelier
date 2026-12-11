// 行上的右键菜单列哪些项（需求 0079、0083，规矩照 0075）：只对着被右键的那一行；先是打开，再是新建，再是拷贝剪切粘贴，
// 再是在别处用它，改掉它本身的放最后一组，移到废纸篓是红字。搜着时没有新建和粘贴（放好的项不在结果里，看不见放到哪了）
import { ROW_KEYS } from './tree-keys.ts';
import type { EntryRow } from './tree-rows.ts';

/** 行菜单里的一项是做什么的。 */
export type RowMenuItemId =
  | 'open'
  | 'openInNewCard'
  | 'newFile'
  | 'newFolder'
  | 'cut'
  | 'copy'
  | 'paste'
  | 'reveal'
  | 'copyPath'
  | 'copyRelativePath'
  | 'rename'
  | 'trash';

/** 行菜单的一项：右边的键是组件声明的哪条快捷键（`shortcutId`），或者树自己认的键（`rowKey`）；灰着时 `isDisabled`。 */
export type RowMenuEntry =
  | { readonly kind: 'separator' }
  | {
      readonly kind: 'item';
      readonly id: RowMenuItemId;
      readonly shortcutId?: string | undefined;
      readonly rowKey?: string | undefined;
      readonly isDanger?: boolean | undefined;
      readonly isDisabled?: boolean | undefined;
    };

type ItemOptions = Omit<Extract<RowMenuEntry, { kind: 'item' }>, 'kind' | 'id'>;

const SEPARATOR: RowMenuEntry = { kind: 'separator' };

function item(id: RowMenuItemId, options: ItemOptions = {}): RowMenuEntry {
  return { kind: 'item', id, ...options };
}

/** 一行的右键菜单：搜着没有、剪贴板里有没有东西。 */
export function rowMenuOf(
  row: EntryRow,
  context: { readonly isSearching: boolean; readonly hasClipboard: boolean },
): RowMenuEntry[] {
  const { isSearching, hasClipboard } = context;
  const openGroup = row.isFolder
    ? []
    : [
        item('open', { shortcutId: 'open' }),
        item('openInNewCard', { shortcutId: 'openInNewCard' }),
      ];
  const createGroup = isSearching
    ? []
    : [item('newFile', { shortcutId: 'newFile' }), item('newFolder', { shortcutId: 'newFolder' })];
  const pasteItem = isSearching
    ? []
    : [item('paste', { shortcutId: 'paste', isDisabled: !hasClipboard })];
  const groups = [
    openGroup,
    createGroup,
    [item('cut', { shortcutId: 'cut' }), item('copy', { shortcutId: 'copy' }), ...pasteItem],
    [
      item('reveal', { shortcutId: 'reveal' }),
      item('copyPath', { shortcutId: 'copyPath' }),
      item('copyRelativePath', { shortcutId: 'copyRelativePath' }),
    ],
    [
      item('rename', { rowKey: ROW_KEYS.rename }),
      item('trash', { shortcutId: 'trash', isDanger: true }),
    ],
  ];
  return groups
    .filter((group) => group.length > 0)
    .flatMap((group, index) => (index === 0 ? group : [SEPARATOR, ...group]));
}
