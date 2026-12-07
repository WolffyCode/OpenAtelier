// 行上的右键菜单（需求 0079）：列哪些项由模型的 rowMenuOf 定，这里配上文案和右边的键（声明成快捷键的从快捷键模型取，
// 改了键跟着变），选了哪项就派对应的命令
import { formatMessage, formatShortcut } from '@openatelier/sdk';
import {
  PopupMenu,
  useKeyboardSettings,
  useShortcutLabeler,
  useText,
  type PopupMenuEntry,
} from '@openatelier/ui';
import type { ReactNode } from 'react';
import { messages } from '../../../i18n/messages.ts';
import { rowMenuOf, type RowMenuItemId } from '../models/row-menu.ts';
import type { EntryRow } from '../models/tree-rows.ts';
import { selectedEntryPaths, type FileTreeState } from '../models/tree-state.ts';
import type { FileTreeHandle } from './tree-list.tsx';

/** 开着的行菜单：对着哪一行、开在屏幕上哪、被右键的那个元素（开着时描一圈线）。 */
export interface OpenRowMenu {
  readonly row: EntryRow;
  readonly anchor: { readonly x: number; readonly y: number };
  readonly target: HTMLElement;
}

type Text = ReturnType<typeof messages.pick>;

const LINE_BREAK = '\n';

const LABEL_KEYS: Readonly<Record<RowMenuItemId, keyof Text>> = {
  open: 'openFile',
  openInNewCard: 'openInNewCard',
  newFile: 'newFile',
  newFolder: 'newFolder',
  reveal: 'revealInFinder',
  copyPath: 'copyPath',
  rename: 'rename',
  trash: 'moveToTrash',
};

/** 把选中的项的路径写进剪贴板，几项就一行一个（照 VS Code）；写不进去时顶上提示一声。 */
export function copySelectedPaths(model: FileTreeHandle, state: FileTreeState): void {
  const paths = selectedEntryPaths(state);
  navigator.clipboard
    .writeText(paths.join(LINE_BREAK))
    .catch(() => model.dispatch('copyFailed', {}));
}

// 选了行菜单里的一项：派对应的命令；拷贝路径不经模型（模型碰不到剪贴板），直接写
function runRowMenuItem(
  model: FileTreeHandle,
  state: FileTreeState,
  target: { readonly row: EntryRow; readonly id: RowMenuItemId },
): void {
  const { row, id } = target;
  const path = row.key;
  const actions: Readonly<Record<RowMenuItemId, () => Promise<unknown>>> = {
    open: () => model.dispatch('openRow', { path, placement: 'rule' }),
    openInNewCard: () => model.dispatch('openRow', { path, placement: 'new-card' }),
    newFile: () => model.dispatch('beginCreate', { isFolder: false, near: path }),
    newFolder: () => model.dispatch('beginCreate', { isFolder: true, near: path }),
    reveal: () => model.dispatch('revealInFileManager', { path }),
    copyPath: async () => copySelectedPaths(model, state),
    rename: () => model.dispatch('beginRename', { path }),
    trash: () => model.dispatch('trashSelected', {}),
  };
  void actions[id]();
}

/** 一行的右键菜单。 */
export function RowMenu(props: {
  readonly model: FileTreeHandle;
  readonly state: FileTreeState;
  readonly menu: OpenRowMenu;
  readonly onClose: () => void;
}): ReactNode {
  const { model, state, menu, onClose } = props;
  const text = useText(messages);
  const shortcutLabelOf = useShortcutLabeler();
  const { platform } = useKeyboardSettings();
  const items = rowMenuOf(menu.row, state.search !== null);
  const entries = items.map((entry): PopupMenuEntry => {
    if (entry.kind === 'separator') {
      return entry;
    }
    const rowKeyLabel =
      entry.rowKey === undefined ? undefined : formatShortcut(entry.rowKey, platform);
    return {
      kind: 'item',
      id: entry.id,
      label: text[LABEL_KEYS[entry.id]],
      isDanger: entry.isDanger,
      shortcutLabel:
        entry.shortcutId === undefined ? rowKeyLabel : shortcutLabelOf(entry.shortcutId),
    };
  });
  const choose = (id: string): void => {
    const item = items.find((entry) => entry.kind === 'item' && entry.id === id);
    onClose();
    if (item?.kind === 'item') {
      runRowMenuItem(model, state, { row: menu.row, id: item.id });
    }
  };
  return (
    <PopupMenu
      label={formatMessage(text.rowMenu, { name: menu.row.entry.name })}
      entries={entries}
      anchor={menu.anchor}
      target={menu.target}
      onChoose={choose}
      onClose={onClose}
    />
  );
}
