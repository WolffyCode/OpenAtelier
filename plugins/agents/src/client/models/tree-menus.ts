import type { TreeCommandCall } from './tree-navigation.ts';
import type { TreeRow } from './tree-rows.ts';

/** 菜单项的名字，视图按它取文案。 */
export type TreeMenuItemId =
  | 'openConversation'
  | 'openConversationInNewCard'
  | 'renameConversation'
  | 'stopConversation'
  | 'archiveConversation'
  | 'newConversationHere'
  | 'removeProject'
  | 'addProject'
  | 'expandAllProjects'
  | 'collapseAllProjects'
  | 'newConversation';

/** 右键菜单里的一项，或者一条分隔线。 */
export type TreeMenuEntry =
  | {
      readonly kind: 'item';
      readonly id: TreeMenuItemId;
      /** 菜单开着时按这个字母直接选。 */
      readonly letter: string;
      /** 右边提示的快捷键。 */
      readonly shortcut?: string;
      readonly isDanger?: boolean;
      readonly call: TreeCommandCall;
    }
  | { readonly kind: 'separator' };

const SEPARATOR: TreeMenuEntry = { kind: 'separator' };

function conversationMenu(
  row: Extract<TreeRow, { readonly kind: 'conversation' }>,
): TreeMenuEntry[] {
  const ref = { hostId: row.hostId, agentId: row.agentId };
  const open: TreeMenuEntry = {
    kind: 'item',
    id: 'openConversation',
    letter: 'O',
    shortcut: '↩',
    call: { command: 'openConversation', input: ref },
  };
  const openInNewCard: TreeMenuEntry = {
    kind: 'item',
    id: 'openConversationInNewCard',
    letter: 'N',
    shortcut: '⇧↩',
    call: { command: 'openConversation', input: { ...ref, placement: 'new-card' } },
  };
  const rename: TreeMenuEntry = {
    kind: 'item',
    id: 'renameConversation',
    letter: 'R',
    call: { command: 'startRename', input: ref },
  };
  const archive: TreeMenuEntry = {
    kind: 'item',
    id: 'archiveConversation',
    letter: 'A',
    shortcut: '⌘⌫',
    call: { command: 'archiveConversation', input: ref },
  };
  if (row.state !== 'running') {
    return [open, openInNewCard, SEPARATOR, rename, SEPARATOR, archive];
  }
  const stop: TreeMenuEntry = {
    kind: 'item',
    id: 'stopConversation',
    letter: 'S',
    shortcut: '⌘.',
    call: { command: 'stopConversation', input: ref },
  };
  return [open, openInNewCard, SEPARATOR, rename, SEPARATOR, stop, archive];
}

function projectMenu(row: Extract<TreeRow, { readonly kind: 'project' }>): TreeMenuEntry[] {
  const ref = { hostId: row.project.hostId, workspaceId: row.project.workspaceId };
  return [
    {
      kind: 'item',
      id: 'newConversationHere',
      letter: 'N',
      call: { command: 'newConversation', input: ref },
    },
    SEPARATOR,
    {
      kind: 'item',
      id: 'removeProject',
      letter: 'X',
      isDanger: true,
      call: { command: 'removeProject', input: ref },
    },
  ];
}

const PROJECTS_SECTION_MENU: readonly TreeMenuEntry[] = [
  { kind: 'item', id: 'addProject', letter: 'A', call: { command: 'addProject', input: {} } },
  SEPARATOR,
  {
    kind: 'item',
    id: 'expandAllProjects',
    letter: 'E',
    call: { command: 'setProjectsCollapsed', input: { isCollapsed: false } },
  },
  {
    kind: 'item',
    id: 'collapseAllProjects',
    letter: 'C',
    call: { command: 'setProjectsCollapsed', input: { isCollapsed: true } },
  },
];

const CHATS_SECTION_MENU: readonly TreeMenuEntry[] = [
  {
    kind: 'item',
    id: 'newConversation',
    letter: 'N',
    shortcut: '⇧⌘O',
    call: { command: 'newConversation', input: {} },
  },
];

/** 一行的右键菜单；「显示更多」「收起」「暂时为空」没有菜单，是空的。 */
export function menuOfRow(row: TreeRow): readonly TreeMenuEntry[] {
  if (row.kind === 'conversation') {
    return conversationMenu(row);
  }
  if (row.kind === 'project') {
    return projectMenu(row);
  }
  if (row.kind === 'section') {
    return row.section === 'projects' ? PROJECTS_SECTION_MENU : CHATS_SECTION_MENU;
  }
  return [];
}
