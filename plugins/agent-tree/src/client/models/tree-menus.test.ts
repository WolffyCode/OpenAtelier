import { describe, expect, test } from 'vitest';
import { agentIn, HOST, project, treeData } from './test-agents.ts';
import { archivedRowsOf } from './tree-archived.ts';
import { menuOfRow, type TreeMenuEntry } from './tree-menus.ts';
import { conversationKeyOf, treeRowsOf, type TreeRow, type TreeView } from './tree-rows.ts';
import { searchTree } from './tree-search.ts';

function namesOf(entries: readonly TreeMenuEntry[]): string[] {
  return entries.map((entry) => {
    if (entry.kind === 'separator') {
      return '-';
    }
    if (entry.kind === 'submenu') {
      return `${entry.letter} ${entry.id} › ${namesOf(entry.entries).join(' ')}`;
    }
    return `${entry.letter} ${entry.id}`;
  });
}

function requireRow(row: TreeRow | undefined): TreeRow {
  if (row === undefined) {
    throw new Error('少了一行');
  }
  return row;
}

function menuNamesOf(row: TreeRow | undefined): string[] {
  return namesOf(menuOfRow(requireRow(row), 'list'));
}

/** 这一行「拷贝 ▸」里能拷的几项。 */
function copiesOf(row: TreeRow | undefined): Extract<TreeMenuEntry, { kind: 'copy' }>[] {
  const copy = menuOfRow(requireRow(row), 'list').find((entry) => entry.kind === 'submenu');
  const entries = copy?.kind === 'submenu' ? copy.entries : [];
  return entries.filter((entry) => entry.kind === 'copy');
}

const VIEW: TreeView = {
  projects: [project('repo')],
  collapsedKeys: [],
  expandedKeys: [],
  pinnedKeys: [],
  selectedKey: null,
};

function conversationsOf(rows: readonly TreeRow[]): TreeRow[] {
  return rows.filter((row) => row.kind === 'conversation');
}

describe('对话的菜单', () => {
  test('项目里的空闲对话：打开｜置顶｜分叉、拷贝 ›｜在访达中显示工作目录｜重命名、归档', () => {
    const rows = treeRowsOf(VIEW, treeData([agentIn('repo', { title: '空闲的' })]));
    expect(menuNamesOf(conversationsOf(rows)[0])).toEqual([
      'O openConversation',
      'N openConversationInNewCard',
      '-',
      'P pinConversation',
      'U markUnread',
      'V selectConversation',
      '-',
      'D forkConversation',
      'C copy › T copyTitle I copyConversationId P copyFolderPath',
      '-',
      'F revealWorkingFolder',
      '-',
      'R renameConversation',
      'A archiveConversation',
    ]);
  });

  test('在跑的：多一项停止这一轮回复，归档叫停止并归档', () => {
    const rows = treeRowsOf(VIEW, treeData([agentIn('repo', { status: 'running' })]));
    expect(menuNamesOf(conversationsOf(rows)[0]).slice(-3)).toEqual([
      'R renameConversation',
      'S stopConversation',
      'A stopAndArchiveConversation',
    ]);
  });

  test('跑完了没看、出错了没看的第二组多一项标为已读；看过的是标为未读；要输入的、在跑的、刚起来的都没有（需求 0159）', () => {
    const rows = treeRowsOf(
      VIEW,
      treeData([
        agentIn('repo', { requiresAttention: true, attentionReason: 'finished' }),
        agentIn('repo', { requiresAttention: true, attentionReason: 'error' }),
        agentIn('repo', { requiresAttention: true, attentionReason: 'permission' }),
        agentIn('repo'),
        agentIn('repo', { status: 'running' }),
      ]),
    );
    const secondGroups = conversationsOf(rows).map((row) => menuNamesOf(row).slice(3, 6));
    expect(secondGroups).toEqual([
      ['P pinConversation', 'U markRead', 'V selectConversation'],
      ['P pinConversation', 'U markRead', 'V selectConversation'],
      ['P pinConversation', 'V selectConversation', '-'],
      ['P pinConversation', 'U markUnread', 'V selectConversation'],
      ['P pinConversation', 'V selectConversation', '-'],
    ]);
    // 刚起来的在列表上算已完成，但后台只给停下了的标回未读
    const starting = treeRowsOf(VIEW, treeData([agentIn('repo', { status: 'initializing' })]));
    expect(menuNamesOf(conversationsOf(starting)[0]).slice(3, 5)).toEqual([
      'P pinConversation',
      'V selectConversation',
    ]);
  });

  test('不带目录的、没标题的：拷贝里没有目录路径、对话标题，也没有在访达中显示', () => {
    const rows = treeRowsOf(VIEW, treeData([agentIn('scratch', { title: null })], ['scratch']));
    expect(menuNamesOf(conversationsOf(rows)[0])).toEqual([
      'O openConversation',
      'N openConversationInNewCard',
      '-',
      'P pinConversation',
      'U markUnread',
      'V selectConversation',
      '-',
      'D forkConversation',
      'C copy › I copyConversationId',
      '-',
      'R renameConversation',
      'A archiveConversation',
    ]);
  });

  test('搜索结果里的对话（需求 0133）：跟列表上同一份，只是没有「选择」；置顶了的也是取消置顶', () => {
    const pinned = agentIn('repo', { title: '修登录' });
    const view = { ...VIEW, pinnedKeys: [conversationKeyOf(HOST, pinned.agent.id)] };
    const data = treeData([pinned]);
    const [listRow] = conversationsOf(treeRowsOf(view, data));
    const [hit] = searchTree(view, data, '登录').groups.flatMap((group) => group.hits);
    const listMenu = menuOfRow(requireRow(listRow), 'list');
    const withoutSelect = listMenu.filter(
      (entry) => entry.kind !== 'item' || entry.id !== 'selectConversation',
    );
    expect(menuOfRow(requireRow(hit), 'search')).toEqual(withoutSelect);
    expect(namesOf(withoutSelect)[3]).toBe('P unpinConversation');
  });

  test('置顶了的是取消置顶；拷贝的值是标题、对话 ID 和目录路径', () => {
    const pinned = agentIn('repo', { title: '修登录' });
    const rows = treeRowsOf(
      { ...VIEW, pinnedKeys: [conversationKeyOf(HOST, pinned.agent.id)] },
      treeData([pinned]),
    );
    const menu = menuOfRow(requireRow(conversationsOf(rows)[0]), 'list');
    expect(namesOf(menu)[3]).toBe('P unpinConversation');
    const copy = menu.find((entry) => entry.kind === 'submenu');
    expect(copy?.kind === 'submenu' ? copy.entries : []).toEqual([
      { kind: 'copy', id: 'copyTitle', letter: 'T', text: '修登录' },
      { kind: 'copy', id: 'copyConversationId', letter: 'I', text: pinned.agent.id },
      { kind: 'copy', id: 'copyFolderPath', letter: 'P', text: '/repo/repo' },
    ]);
  });

  test('CLI 给了会话编号：拷贝里在对话 ID 后面多「<CLI> 会话 ID」和「恢复命令」；没有恢复命令的 CLI 只多会话 ID（需求 0161）', () => {
    const claude = agentIn('repo', {
      provider: 'claude',
      cliSession: { id: 'cli-1', resumeCommand: 'claude --resume cli-1' },
    });
    const other = agentIn('repo', {
      provider: 'someone',
      cliSession: { id: 'cli-2', resumeCommand: null },
    });
    const [claudeRow, otherRow] = conversationsOf(treeRowsOf(VIEW, treeData([claude, other])));
    expect(copiesOf(claudeRow).slice(1, 4)).toEqual([
      { kind: 'copy', id: 'copyConversationId', letter: 'I', text: claude.agent.id },
      { kind: 'copy', id: 'copyCliSessionId', letter: 'S', text: 'cli-1', provider: 'claude' },
      { kind: 'copy', id: 'copyResumeCommand', letter: 'R', text: 'claude --resume cli-1' },
    ]);
    expect(copiesOf(otherRow).map((entry) => entry.id)).toEqual([
      'copyTitle',
      'copyConversationId',
      'copyCliSessionId',
      'copyFolderPath',
    ]);
  });

  test('已归档视图里的：只读打开｜恢复到原位置', () => {
    const data = treeData([agentIn('repo', { archivedAt: '2026-12-05T11:00:00Z' })]);
    const rows = archivedRowsOf(VIEW, data, { scope: null, shownCount: 12 });
    expect(menuNamesOf(rows.find((row) => row.kind === 'archived'))).toEqual([
      'O openArchivedConversation',
      '-',
      'U unarchiveConversation',
    ]);
    expect(menuNamesOf(rows.find((row) => row.kind === 'archivedGroup'))).toEqual([]);
  });
});

describe('项目和分区的菜单', () => {
  test('项目：新建｜在访达中显示、拷贝路径｜从这棵树移除；没有没看的、没有归档的时中间那组不出', () => {
    const rows = treeRowsOf(VIEW, treeData([agentIn('repo')]));
    expect(menuNamesOf(rows.find((row) => row.kind === 'project'))).toEqual([
      'N newConversationHere',
      '-',
      'F revealProject',
      'C copyProjectPath',
      '-',
      'X removeProject',
    ]);
  });

  test('项目有没看的、有归档的：多一组全部标为已读、查看已归档（N）', () => {
    const data = treeData([
      agentIn('repo', { requiresAttention: true, attentionReason: 'finished' }),
      agentIn('repo', { archivedAt: '2026-12-05T11:00:00Z' }),
      agentIn('repo', { archivedAt: '2026-12-05T10:00:00Z' }),
    ]);
    const projectRow = treeRowsOf(VIEW, data).find((row) => row.kind === 'project');
    expect(menuNamesOf(projectRow).slice(4)).toEqual([
      '-',
      'R markProjectRead',
      'V viewArchived',
      '-',
      'X removeProject',
    ]);
    expect(projectRow === undefined ? [] : menuOfRow(projectRow, 'list')).toContainEqual(
      expect.objectContaining({
        id: 'viewArchived',
        count: 2,
        call: { command: 'openArchived', input: { scope: projectRow?.key } },
      }),
    );
  });

  test('分区：「项目」添加、全部展开收起；「对话」新建、有归档时查看已归档；「置顶」全部取消置顶；「暂无项目」「暂无对话」没有菜单', () => {
    const pinned = agentIn('repo');
    const data = treeData(
      [pinned, agentIn('loose', { archivedAt: '2026-12-05T09:00:00Z' })],
      ['loose'],
    );
    const rows = treeRowsOf(
      { ...VIEW, pinnedKeys: [conversationKeyOf(HOST, pinned.agent.id)] },
      data,
    );
    const [pinnedSection, projects, chats] = rows.filter((row) => row.kind === 'section');
    expect(menuNamesOf(pinnedSection)).toEqual(['U unpinAll']);
    expect(menuNamesOf(projects)).toEqual([
      'A addProject',
      '-',
      'E expandAllProjects',
      'C collapseAllProjects',
    ]);
    expect(menuNamesOf(chats)).toEqual(['N newConversation', 'V viewArchived']);
    expect(menuNamesOf(rows.find((row) => row.kind === 'empty'))).toEqual([]);
  });
});
