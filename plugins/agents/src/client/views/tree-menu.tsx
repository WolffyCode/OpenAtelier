import { formatMessage } from '@openatelier/sdk';
import { PopupMenu, useShortcutLabeler, useText, type PopupMenuEntry } from '@openatelier/ui';
import type { ReactNode } from 'react';
import { treeMessages } from '../../../i18n/tree-messages.ts';
import type { TreeMenuEntry, TreeMenuItemId } from '../models/tree-menus.ts';

type MenuItem = Extract<TreeMenuEntry, { readonly kind: 'item' }>;
type MessageKey = keyof ReturnType<typeof treeMessages.pick>;

const LABEL_KEYS: Readonly<Record<TreeMenuItemId, MessageKey>> = {
  openConversation: 'menuOpenConversation',
  openConversationInNewCard: 'menuOpenConversationInNewCard',
  renameConversation: 'menuRenameConversation',
  archiveConversation: 'menuArchiveConversation',
  unarchiveConversation: 'menuUnarchiveConversation',
  viewArchived: 'menuViewArchived',
  stopConversation: 'menuStopConversation',
  newConversationHere: 'menuNewConversationHere',
  removeProject: 'menuRemoveProject',
  addProject: 'menuAddProject',
  expandAllProjects: 'menuExpandAllProjects',
  collapseAllProjects: 'menuCollapseAllProjects',
  newConversation: 'menuNewConversation',
};

/**
 * 树卡里的右键菜单：把这一行的菜单项配上文案和右边的键（声明成快捷键的从快捷键模型取，改了键跟着变），交给公共的弹出菜单画。
 */
export function TreeMenu(props: {
  readonly label: string;
  readonly entries: readonly TreeMenuEntry[];
  readonly anchor: { readonly x: number; readonly y: number };
  readonly onChoose: (item: MenuItem) => void;
  readonly onClose: () => void;
}): ReactNode {
  const text = useText(treeMessages);
  const shortcutLabelOf = useShortcutLabeler();
  const entries = props.entries.map((entry): PopupMenuEntry => {
    if (entry.kind === 'separator') {
      return entry;
    }
    const label = text[LABEL_KEYS[entry.id]];
    return {
      kind: 'item',
      id: entry.id,
      label: entry.count === undefined ? label : formatMessage(label, { count: entry.count }),
      letter: entry.letter,
      isDanger: entry.isDanger,
      shortcutLabel:
        entry.shortcutId === undefined ? entry.keyHint : shortcutLabelOf(entry.shortcutId),
    };
  });
  const choose = (id: string): void => {
    const item = props.entries.find(
      (entry): entry is MenuItem => entry.kind === 'item' && entry.id === id,
    );
    if (item !== undefined) {
      props.onChoose(item);
    }
  };
  return (
    <PopupMenu
      label={props.label}
      entries={entries}
      anchor={props.anchor}
      onChoose={choose}
      onClose={props.onClose}
    />
  );
}
