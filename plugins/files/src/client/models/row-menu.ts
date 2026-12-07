// 行上的右键菜单列哪些项（需求 0079，规矩照 0075）：只对着被右键的那一行；先是打开，再是新建，再是在别处用它，
// 改掉它本身的放最后一组，移到废纸篓是红字。搜着时没有新建（名字框只能插在树里）
import { ROW_KEYS } from './tree-keys.ts';
import type { EntryRow } from './tree-rows.ts';

/** 行菜单里的一项是做什么的。 */
export type RowMenuItemId =
  'open' | 'openInNewCard' | 'newFile' | 'newFolder' | 'reveal' | 'copyPath' | 'rename' | 'trash';

/** 行菜单的一项：右边的键是组件声明的哪条快捷键（`shortcutId`），或者树自己认的键（`rowKey`）。 */
export type RowMenuEntry =
  | { readonly kind: 'separator' }
  | {
      readonly kind: 'item';
      readonly id: RowMenuItemId;
      readonly shortcutId?: string | undefined;
      readonly rowKey?: string | undefined;
      readonly isDanger?: boolean | undefined;
    };

const SEPARATOR: RowMenuEntry = { kind: 'separator' };

function item(
  id: RowMenuItemId,
  keys: Pick<Extract<RowMenuEntry, { kind: 'item' }>, 'shortcutId' | 'rowKey' | 'isDanger'> = {},
): RowMenuEntry {
  return { kind: 'item', id, ...keys };
}

/** 一行的右键菜单。 */
export function rowMenuOf(row: EntryRow, isSearching: boolean): RowMenuEntry[] {
  const openGroup = row.isFolder
    ? []
    : [
        item('open', { shortcutId: 'open' }),
        item('openInNewCard', { shortcutId: 'openInNewCard' }),
      ];
  const createGroup = isSearching
    ? []
    : [item('newFile', { shortcutId: 'newFile' }), item('newFolder', { shortcutId: 'newFolder' })];
  const groups = [
    openGroup,
    createGroup,
    [item('reveal', { shortcutId: 'reveal' }), item('copyPath', { shortcutId: 'copyPath' })],
    [
      item('rename', { rowKey: ROW_KEYS.rename }),
      item('trash', { shortcutId: 'trash', isDanger: true }),
    ],
  ];
  return groups
    .filter((group) => group.length > 0)
    .flatMap((group, index) => (index === 0 ? group : [SEPARATOR, ...group]));
}
