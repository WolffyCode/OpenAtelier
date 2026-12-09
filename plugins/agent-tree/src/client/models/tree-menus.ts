// agent对话树每种行的右键菜单（需求 0085，照维护者确认过的效果稿）：这里只定有哪些项、怎么分组、字母、右边的键和
// 要调的命令；文案在视图里。分组照 docs/plugins.md「右键菜单」：改掉它本身的（改名、归档、移除）放最后一组
import type { AgentId, HostId } from '@openatelier/sdk';
import { isUnread } from './conversation-state.ts';
import type { TREE_SHORTCUT_KEYS } from './tree-keys.ts';
import type { TreeCommandCall } from './tree-navigation.ts';
import { SECTION_KEYS, type TreeRow } from './tree-rows.ts';

/** 调树模型命令的菜单项的名字，视图按它取文案。 */
export type TreeMenuItemId =
  | 'openConversation'
  | 'openConversationInNewCard'
  | 'openArchivedConversation'
  | 'pinConversation'
  | 'unpinConversation'
  | 'markRead'
  | 'markUnread'
  | 'selectConversation'
  | 'forkConversation'
  | 'exportMarkdown'
  | 'revealWorkingFolder'
  | 'renameConversation'
  | 'stopConversation'
  | 'archiveConversation'
  | 'stopAndArchiveConversation'
  | 'unarchiveConversation'
  | 'newConversationHere'
  | 'revealProject'
  | 'markProjectRead'
  | 'viewArchived'
  | 'removeProject'
  | 'addProject'
  | 'expandAllProjects'
  | 'collapseAllProjects'
  | 'newConversation'
  | 'unpinAll';

/** 把一段字拷进剪贴板的菜单项的名字。 */
export type TreeCopyItemId =
  | 'copyTitle'
  | 'copyConversationId'
  | 'copyCliSessionId'
  | 'copyResumeCommand'
  | 'copyFolderPath'
  | 'copyProjectPath';

/**
 * 菜单里的一行：调树模型命令的一项、拷一段字的一项（选了派 `copyText`，子菜单右边显示要拷的字）、一个子菜单，或者一条分隔线。
 * `letter` 是菜单开着时直接选它的字母。
 */
export type TreeMenuEntry =
  | {
      readonly kind: 'item';
      readonly id: TreeMenuItemId;
      readonly letter: string;
      /** 右边写哪条声明的快捷键的键（agent对话树的 `shortcuts` 里的 id），改了键跟着变。 */
      readonly shortcutId?: keyof typeof TREE_SHORTCUT_KEYS;
      /** 右边写的不是声明的快捷键、而是列表自己认的键（↩ 打开）。 */
      readonly keyHint?: string;
      /** 文案里要填的数，比如「查看已归档（N）」。 */
      readonly count?: number;
      readonly call: TreeCommandCall;
    }
  | {
      readonly kind: 'copy';
      readonly id: TreeCopyItemId;
      readonly letter: string;
      readonly text: string;
      /** 「<CLI> 会话 ID」的 CLI 是哪个提供方（`agent.provider`），视图按它写名字。 */
      readonly provider?: string;
    }
  | {
      readonly kind: 'submenu';
      readonly id: 'copy';
      readonly letter: string;
      readonly entries: readonly TreeMenuEntry[];
    }
  | { readonly kind: 'separator' };

/**
 * 菜单开在哪一面上：列表的行，或者搜索结果（需求 0133）。两处对话的菜单一样，只是搜索结果里没有「选择」：
 * 选择模式只在列表上，开搜索会退出它。
 */
export type MenuSurface = 'list' | 'search';

type RowOf<Kind extends TreeRow['kind']> = Extract<TreeRow, { readonly kind: Kind }>;
type ConversationRef = { readonly hostId: HostId; readonly agentId: AgentId };
type Item = Extract<TreeMenuEntry, { readonly kind: 'item' }>;

const SEPARATOR: TreeMenuEntry = { kind: 'separator' };
// 列表上按 ↩ 就是打开，菜单里写给用户看
const RETURN = { keyHint: '↩' } as const;

function item(id: TreeMenuItemId, letter: string, call: TreeCommandCall): Item {
  return { kind: 'item', id, letter, call };
}

/** 把几组项拼成一份菜单：空的组不要，组和组之间一条分隔线。 */
function joinGroups(groups: readonly (readonly TreeMenuEntry[])[]): TreeMenuEntry[] {
  const entries: TreeMenuEntry[] = [];
  for (const group of groups.filter((each) => each.length > 0)) {
    if (entries.length > 0) {
      entries.push(SEPARATOR);
    }
    entries.push(...group);
  }
  return entries;
}

// 「查看已归档（N）」：这一处没有归档的对话时不出
function viewArchivedItems(scope: string, count: number): TreeMenuEntry[] {
  if (count === 0) {
    return [];
  }
  return [{ ...item('viewArchived', 'V', { command: 'openArchived', input: { scope } }), count }];
}

// CLI 的会话编号和恢复命令（需求 0161）：CLI 还没给编号的两项都没有，这个 CLI 没有接着聊的命令的没有「恢复命令」
function cliSessionCopies(row: RowOf<'conversation'>): TreeMenuEntry[] {
  if (row.cliSession === null) {
    return [];
  }
  const { id, resumeCommand } = row.cliSession;
  const sessionId: TreeMenuEntry = {
    kind: 'copy',
    id: 'copyCliSessionId',
    letter: 'S',
    text: id,
    provider: row.provider,
  };
  if (resumeCommand === null) {
    return [sessionId];
  }
  return [sessionId, { kind: 'copy', id: 'copyResumeCommand', letter: 'R', text: resumeCommand }];
}

// 拷贝 ›：没标题的没有「对话标题」，不带目录的没有「目录路径」
function copySubmenu(row: RowOf<'conversation'>): TreeMenuEntry {
  const title: TreeMenuEntry[] =
    row.title === null ? [] : [{ kind: 'copy', id: 'copyTitle', letter: 'T', text: row.title }];
  const folder: TreeMenuEntry[] =
    row.folderPath === null
      ? []
      : [{ kind: 'copy', id: 'copyFolderPath', letter: 'P', text: row.folderPath }];
  const id: TreeMenuEntry = {
    kind: 'copy',
    id: 'copyConversationId',
    letter: 'I',
    text: row.agentId,
  };
  const entries = [...title, id, ...cliSessionCopies(row), ...folder];
  return { kind: 'submenu', id: 'copy', letter: 'C', entries };
}

// 同一个字母 U：没看的标为已读，看过的（已完成）标回未读；在跑的、要输入的两样都没有
function readToggleOf(row: RowOf<'conversation'>, ref: ConversationRef): TreeMenuEntry[] {
  if (isUnread(row.state)) {
    return [item('markRead', 'U', { command: 'markRead', input: ref })];
  }
  if (row.state === 'done') {
    return [item('markUnread', 'U', { command: 'markUnread', input: ref })];
  }
  return [];
}

// 置顶或取消置顶、标为已读（跑完了没看、出错了没看的）或标为未读（看过的，需求 0159）、选择（进选择模式，需求 0088；只在列表上）
function markGroup(
  row: RowOf<'conversation'>,
  ref: ConversationRef,
  surface: MenuSurface,
): TreeMenuEntry[] {
  const pin = row.isPinned
    ? item('unpinConversation', 'P', { command: 'setPinned', input: { ...ref, isPinned: false } })
    : item('pinConversation', 'P', { command: 'setPinned', input: { ...ref, isPinned: true } });
  const markRead: TreeMenuEntry[] = readToggleOf(row, ref);
  const select: TreeMenuEntry[] =
    surface === 'list'
      ? [item('selectConversation', 'V', { command: 'startSelection', input: { key: row.key } })]
      : [];
  return [pin, ...markRead, ...select];
}

// 改名、停止这一轮回复（在跑时）、归档（在跑时是停止并归档…，要先确认）
function changeGroup(row: RowOf<'conversation'>, ref: ConversationRef): TreeMenuEntry[] {
  const rename = item('renameConversation', 'R', { command: 'startRename', input: ref });
  const archiveCall: TreeCommandCall = { command: 'archiveConversation', input: ref };
  const archiveShortcut = { shortcutId: 'archive' } as const;
  if (row.state !== 'running') {
    return [rename, { ...item('archiveConversation', 'A', archiveCall), ...archiveShortcut }];
  }
  const stopCall: TreeCommandCall = { command: 'stopConversation', input: ref };
  return [
    rename,
    { ...item('stopConversation', 'S', stopCall), shortcutId: 'stop' },
    { ...item('stopAndArchiveConversation', 'A', archiveCall), ...archiveShortcut },
  ];
}

// 「在访达中显示工作目录」：在项目里的才有。树现在只列本机的对话（tree-sources），都能在访达里显示；多端时再按 host 分
function revealGroup(row: RowOf<'conversation'>): TreeMenuEntry[] {
  if (row.folderPath === null) {
    return [];
  }
  const call: TreeCommandCall = {
    command: 'revealFolder',
    input: { hostId: row.hostId, path: row.folderPath },
  };
  return [item('revealWorkingFolder', 'F', call)];
}

function conversationMenu(row: RowOf<'conversation'>, surface: MenuSurface): TreeMenuEntry[] {
  const ref = { hostId: row.hostId, agentId: row.agentId };
  const openInNewCard: TreeCommandCall = {
    command: 'openConversation',
    input: { ...ref, placement: 'new-card' },
  };
  return joinGroups([
    [
      { ...item('openConversation', 'O', { command: 'openConversation', input: ref }), ...RETURN },
      { ...item('openConversationInNewCard', 'N', openInNewCard), shortcutId: 'openInNewCard' },
    ],
    markGroup(row, ref, surface),
    [
      item('forkConversation', 'D', { command: 'forkConversation', input: ref }),
      copySubmenu(row),
      item('exportMarkdown', 'E', { command: 'exportMarkdown', input: ref }),
    ],
    revealGroup(row),
    changeGroup(row, ref),
  ]);
}

function archivedMenu(row: RowOf<'archived'>): TreeMenuEntry[] {
  const ref = { hostId: row.hostId, agentId: row.agentId };
  const open: TreeCommandCall = { command: 'openConversation', input: ref };
  return joinGroups([
    [{ ...item('openArchivedConversation', 'O', open), ...RETURN }],
    [item('unarchiveConversation', 'U', { command: 'unarchiveConversation', input: ref })],
  ]);
}

function projectMenu(row: RowOf<'project'>): TreeMenuEntry[] {
  const ref = { hostId: row.project.hostId, workspaceId: row.project.workspaceId };
  const reveal: TreeCommandCall = {
    command: 'revealFolder',
    input: { hostId: row.project.hostId, path: row.path },
  };
  const markRead: TreeMenuEntry[] =
    row.unreadCount === 0
      ? []
      : [item('markProjectRead', 'R', { command: 'markProjectRead', input: ref })];
  return joinGroups([
    [item('newConversationHere', 'N', { command: 'newConversation', input: ref })],
    [
      item('revealProject', 'F', reveal),
      { kind: 'copy', id: 'copyProjectPath', letter: 'C', text: row.path },
    ],
    [...markRead, ...viewArchivedItems(row.key, row.archivedCount)],
    [item('removeProject', 'X', { command: 'removeProject', input: ref })],
  ]);
}

const PROJECTS_SECTION_MENU: readonly TreeMenuEntry[] = joinGroups([
  [item('addProject', 'A', { command: 'addProject', input: {} })],
  [
    item('expandAllProjects', 'E', {
      command: 'setProjectsCollapsed',
      input: { isCollapsed: false },
    }),
    item('collapseAllProjects', 'C', {
      command: 'setProjectsCollapsed',
      input: { isCollapsed: true },
    }),
  ],
]);

const PINNED_SECTION_MENU: readonly TreeMenuEntry[] = [
  item('unpinAll', 'U', { command: 'unpinAll', input: {} }),
];

function chatsSectionMenu(row: RowOf<'section'>): TreeMenuEntry[] {
  const newConversation = item('newConversation', 'N', { command: 'newConversation', input: {} });
  return [
    { ...newConversation, shortcutId: 'newConversation' },
    ...viewArchivedItems(SECTION_KEYS.chats, row.archivedCount),
  ];
}

function sectionMenu(row: RowOf<'section'>): readonly TreeMenuEntry[] {
  if (row.section === 'pinned') {
    return PINNED_SECTION_MENU;
  }
  return row.section === 'projects' ? PROJECTS_SECTION_MENU : chatsSectionMenu(row);
}

/** 一行的右键菜单（悬停的「⋯」开的也是它）；「显示更多」「收起」「暂时为空」、已归档视图的组名没有菜单，是空的。 */
export function menuOfRow(row: TreeRow, surface: MenuSurface): readonly TreeMenuEntry[] {
  if (row.kind === 'conversation') {
    return conversationMenu(row, surface);
  }
  if (row.kind === 'archived') {
    return archivedMenu(row);
  }
  if (row.kind === 'project') {
    return projectMenu(row);
  }
  return row.kind === 'section' ? sectionMenu(row) : [];
}
