import type { AgentId, HostId } from '@openatelier/sdk';
import type { TREE_SHORTCUT_KEYS } from './tree-keys.ts';
import type { TreeCommandCall } from './tree-navigation.ts';
import { SECTION_KEYS, type TreeRow } from './tree-rows.ts';

/** 菜单项的名字，视图按它取文案。 */
export type TreeMenuItemId =
  | 'openConversation'
  | 'openConversationInNewCard'
  | 'renameConversation'
  | 'stopConversation'
  | 'archiveConversation'
  | 'unarchiveConversation'
  | 'viewArchived'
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
      /** 右边写哪条声明的快捷键的键（树卡的 `shortcuts` 里的 id），改了键跟着变。 */
      readonly shortcutId?: keyof typeof TREE_SHORTCUT_KEYS;
      /** 右边写的不是声明的快捷键、而是列表自己认的键（↩ 打开）。 */
      readonly keyHint?: string;
      readonly isDanger?: boolean;
      /** 文案里要填的数，比如「查看已归档（N）」。 */
      readonly count?: number;
      readonly call: TreeCommandCall;
    }
  | { readonly kind: 'separator' };

const SEPARATOR: TreeMenuEntry = { kind: 'separator' };

type RowOf<Kind extends TreeRow['kind']> = Extract<TreeRow, { readonly kind: Kind }>;
function openItem(ref: { readonly hostId: HostId; readonly agentId: AgentId }): TreeMenuEntry {
  return {
    kind: 'item',
    id: 'openConversation',
    letter: 'O',
    keyHint: '↩',
    call: { command: 'openConversation', input: ref },
  };
}

// 「查看已归档（N）」：这一处没有归档的对话时不出
function viewArchivedItems(scope: string, count: number): TreeMenuEntry[] {
  if (count === 0) {
    return [];
  }
  const call: TreeCommandCall = { command: 'openArchived', input: { scope } };
  return [{ kind: 'item', id: 'viewArchived', letter: 'V', count, call }];
}

function conversationMenu(row: RowOf<'conversation'>): TreeMenuEntry[] {
  const ref = { hostId: row.hostId, agentId: row.agentId };
  const open = openItem(ref);
  const openInNewCard: TreeMenuEntry = {
    kind: 'item',
    id: 'openConversationInNewCard',
    letter: 'N',
    shortcutId: 'openInNewCard',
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
    shortcutId: 'archive',
    call: { command: 'archiveConversation', input: ref },
  };
  if (row.state !== 'running') {
    return [open, openInNewCard, SEPARATOR, rename, SEPARATOR, archive];
  }
  const stop: TreeMenuEntry = {
    kind: 'item',
    id: 'stopConversation',
    letter: 'S',
    shortcutId: 'stop',
    call: { command: 'stopConversation', input: ref },
  };
  return [open, openInNewCard, SEPARATOR, rename, SEPARATOR, stop, archive];
}

function archivedMenu(row: RowOf<'archived'>): TreeMenuEntry[] {
  const ref = { hostId: row.hostId, agentId: row.agentId };
  return [
    openItem(ref),
    SEPARATOR,
    {
      kind: 'item',
      id: 'unarchiveConversation',
      letter: 'U',
      call: { command: 'unarchiveConversation', input: ref },
    },
  ];
}

function projectMenu(row: RowOf<'project'>): TreeMenuEntry[] {
  const ref = { hostId: row.project.hostId, workspaceId: row.project.workspaceId };
  return [
    {
      kind: 'item',
      id: 'newConversationHere',
      letter: 'N',
      call: { command: 'newConversation', input: ref },
    },
    ...viewArchivedItems(row.key, row.archivedCount),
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

function chatsSectionMenu(row: RowOf<'section'>): TreeMenuEntry[] {
  return [
    {
      kind: 'item',
      id: 'newConversation',
      letter: 'N',
      shortcutId: 'newConversation',
      call: { command: 'newConversation', input: {} },
    },
    ...viewArchivedItems(SECTION_KEYS.chats, row.archivedCount),
  ];
}

/** 一行的右键菜单；「显示更多」「收起」「暂时为空」「已归档 N ›」这类提示和入口没有菜单，是空的。 */
export function menuOfRow(row: TreeRow): readonly TreeMenuEntry[] {
  if (row.kind === 'conversation') {
    return conversationMenu(row);
  }
  if (row.kind === 'archived') {
    return archivedMenu(row);
  }
  if (row.kind === 'project') {
    return projectMenu(row);
  }
  if (row.kind === 'section') {
    return row.section === 'projects' ? PROJECTS_SECTION_MENU : chatsSectionMenu(row);
  }
  return [];
}
