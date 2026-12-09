import { formatMessage } from '@openatelier/sdk';
import { PopupMenu, useShortcutLabeler, useText, type PopupMenuEntry } from '@openatelier/ui';
import type { ReactNode } from 'react';
import { treeMessages } from '../../../i18n/tree-messages.ts';
import type { TreeCopyItemId, TreeMenuEntry, TreeMenuItemId } from '../models/tree-menus.ts';

/** 菜单里能选的一项：调命令的，或者拷一段字的。 */
export type ChosenMenuEntry = Extract<TreeMenuEntry, { readonly kind: 'item' | 'copy' }>;
type MessageKey = keyof ReturnType<typeof treeMessages.pick>;
type Text = ReturnType<typeof treeMessages.pick>;

const LABEL_KEYS: Readonly<Record<TreeMenuItemId | TreeCopyItemId | 'copy', MessageKey>> = {
  openConversation: 'menuOpenConversation',
  openConversationInNewCard: 'menuOpenConversationInNewCard',
  openArchivedConversation: 'menuOpenArchivedConversation',
  pinConversation: 'menuPinConversation',
  unpinConversation: 'menuUnpinConversation',
  markRead: 'menuMarkRead',
  markUnread: 'menuMarkUnread',
  selectConversation: 'menuSelectConversation',
  forkConversation: 'menuForkConversation',
  copy: 'menuCopy',
  copyTitle: 'menuCopyTitle',
  copyConversationId: 'menuCopyConversationId',
  copyCliSessionId: 'menuCopyCliSessionId',
  copyResumeCommand: 'menuCopyResumeCommand',
  copyFolderPath: 'menuCopyFolderPath',
  copyProjectPath: 'menuCopyProjectPath',
  revealWorkingFolder: 'menuRevealWorkingFolder',
  renameConversation: 'menuRenameConversation',
  stopConversation: 'menuStopConversation',
  archiveConversation: 'menuArchiveConversation',
  stopAndArchiveConversation: 'menuStopAndArchiveConversation',
  unarchiveConversation: 'menuUnarchiveConversation',
  newConversationHere: 'menuNewConversationHere',
  revealProject: 'menuRevealProject',
  markProjectRead: 'menuMarkProjectRead',
  viewArchived: 'menuViewArchived',
  removeProject: 'menuRemoveProject',
  addProject: 'menuAddProject',
  expandAllProjects: 'menuExpandAllProjects',
  collapseAllProjects: 'menuCollapseAllProjects',
  newConversation: 'menuNewConversation',
  unpinAll: 'menuUnpinAll',
};

// 「<CLI> 会话 ID」里 CLI 的简称：维护者定的叫法是「Claude 会话 ID」，不认得的 CLI 写 CLI
const CLI_SHORT_NAME_KEYS: ReadonlyMap<string, MessageKey> = new Map([
  ['claude', 'cliShortClaude'],
  ['codex', 'cliCodex'],
]);

function copyLabelOf(
  entry: Extract<TreeMenuEntry, { readonly kind: 'copy' }>,
  label: string,
  text: Text,
): string {
  if (entry.provider === undefined) {
    return label;
  }
  const cli = text[CLI_SHORT_NAME_KEYS.get(entry.provider) ?? 'cliShortOther'];
  return formatMessage(label, { cli });
}

/** 把树的菜单项配上文案和右边的字，交给公共的弹出菜单；`isInSubmenu` 时拷贝的项右边写要拷的值。 */
function popupEntriesOf(
  entries: readonly TreeMenuEntry[],
  labels: { readonly text: Text; readonly shortcutLabelOf: (id: string) => string | undefined },
  isInSubmenu: boolean,
): PopupMenuEntry[] {
  const { text, shortcutLabelOf } = labels;
  return entries.map((entry): PopupMenuEntry => {
    if (entry.kind === 'separator') {
      return entry;
    }
    const label = text[LABEL_KEYS[entry.id]];
    const common = { kind: 'item', id: entry.id, label, letter: entry.letter } as const;
    if (entry.kind === 'submenu') {
      return { ...common, submenu: popupEntriesOf(entry.entries, labels, true) };
    }
    if (entry.kind === 'copy') {
      // 放不下时菜单自己省略，鼠标停上去看全文（需求 0086）
      const copyLabel = copyLabelOf(entry, label, text);
      return { ...common, label: copyLabel, hint: isInSubmenu ? entry.text : undefined };
    }
    const shortcutLabel =
      entry.shortcutId === undefined ? entry.keyHint : shortcutLabelOf(entry.shortcutId);
    return {
      ...common,
      label: entry.count === undefined ? label : formatMessage(label, { count: entry.count }),
      shortcutLabel,
    };
  });
}

/** 在菜单（连同子菜单）里按 id 找选中的那一项。 */
function chosenEntryOf(entries: readonly TreeMenuEntry[], id: string): ChosenMenuEntry | undefined {
  for (const entry of entries) {
    if (entry.kind === 'submenu') {
      const inner = chosenEntryOf(entry.entries, id);
      if (inner !== undefined) {
        return inner;
      }
      continue;
    }
    const isChosen = entry.kind !== 'separator' && entry.id === id;
    if (isChosen) {
      return entry;
    }
  }
  return undefined;
}

/**
 * agent对话树里的右键菜单：把这一行的菜单项配上文案和右边的键（声明成快捷键的从快捷键模型取，改了键跟着变），交给公共的弹出菜单画。
 * `target` 是菜单对着的那一行，开着时描一圈线（需求 0075）。
 */
export function TreeMenu(props: {
  readonly label: string;
  readonly entries: readonly TreeMenuEntry[];
  readonly anchor: { readonly x: number; readonly y: number };
  readonly target: HTMLElement | undefined;
  readonly onChoose: (entry: ChosenMenuEntry) => void;
  readonly onClose: () => void;
}): ReactNode {
  const text = useText(treeMessages);
  const shortcutLabelOf = useShortcutLabeler();
  const entries = popupEntriesOf(props.entries, { text, shortcutLabelOf }, false);
  const choose = (id: string): void => {
    const entry = chosenEntryOf(props.entries, id);
    if (entry !== undefined) {
      props.onChoose(entry);
    }
  };
  return (
    <PopupMenu
      label={props.label}
      entries={entries}
      anchor={props.anchor}
      target={props.target}
      onChoose={choose}
      onClose={props.onClose}
    />
  );
}
