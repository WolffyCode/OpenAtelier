import { describe, expect, test } from 'vitest';
import { agentIn, project, treeData } from './test-agents.ts';
import { archivedRowsOf } from './tree-archived.ts';
import { menuOfRow } from './tree-menus.ts';
import { treeRowsOf, type TreeRow } from './tree-rows.ts';

function idsOf(row: TreeRow | undefined): string[] {
  if (row === undefined) {
    throw new Error('少了一行');
  }
  return menuOfRow(row).map((entry) =>
    entry.kind === 'item' ? `${entry.letter} ${entry.id}` : '-',
  );
}

describe('右键菜单', () => {
  const rows = treeRowsOf(
    { projects: [project('repo')], collapsedKeys: [], expandedKeys: [], selectedKey: null },
    treeData([agentIn('repo', { status: 'running' }), agentIn('repo', { title: '空闲的' })]),
  );

  test('对话：在对话卡中打开、在新的对话卡中打开、重命名、归档；运行中多一项停止这一轮回复', () => {
    const [running, idle] = rows.filter((row) => row.kind === 'conversation');
    expect(idsOf(running)).toEqual([
      'O openConversation',
      'N openConversationInNewCard',
      '-',
      'R renameConversation',
      '-',
      'S stopConversation',
      'A archiveConversation',
    ]);
    expect(idsOf(idle)).toEqual([
      'O openConversation',
      'N openConversationInNewCard',
      '-',
      'R renameConversation',
      '-',
      'A archiveConversation',
    ]);
  });

  test('项目：在这个目录新建对话、从这棵树移除；分区标题各有各的；「暂时为空」没有菜单', () => {
    expect(idsOf(rows.find((row) => row.kind === 'project'))).toEqual([
      'N newConversationHere',
      '-',
      'X removeProject',
    ]);
    const [projects, chats] = rows.filter((row) => row.kind === 'section');
    expect(idsOf(projects)).toEqual([
      'A addProject',
      '-',
      'E expandAllProjects',
      'C collapseAllProjects',
    ]);
    expect(idsOf(chats)).toEqual(['N newConversation']);
    expect(idsOf(rows.find((row) => row.kind === 'empty'))).toEqual([]);
  });

  test('有归档时项目和「对话」分区多一项「查看已归档（N）」；归档了的对话：在对话卡中打开、恢复', () => {
    const view = { projects: [project('repo')], collapsedKeys: [], expandedKeys: [] };
    const data = treeData(
      [
        agentIn('repo', { archivedAt: '2026-12-05T11:00:00Z' }),
        agentIn('repo', { archivedAt: '2026-12-05T10:00:00Z' }),
        agentIn('loose', { archivedAt: '2026-12-05T09:00:00Z' }),
      ],
      ['loose'],
    );
    const listRows = treeRowsOf({ ...view, selectedKey: null }, data);
    const projectRow = listRows.find((row) => row.kind === 'project');
    expect(idsOf(projectRow)).toEqual([
      'N newConversationHere',
      'V viewArchived',
      '-',
      'X removeProject',
    ]);
    expect(projectRow === undefined ? [] : menuOfRow(projectRow)).toContainEqual(
      expect.objectContaining({
        id: 'viewArchived',
        count: 2,
        call: { command: 'openArchived', input: { scope: projectRow?.key } },
      }),
    );
    const chats = listRows.find((row) => row.kind === 'section' && row.section === 'chats');
    expect(idsOf(chats)).toEqual(['N newConversation', 'V viewArchived']);
    expect(idsOf(listRows.find((row) => row.kind === 'archivedEntry'))).toEqual([]);
    const archivedRows = archivedRowsOf(view, data, { scope: null, shownCount: 12 });
    expect(idsOf(archivedRows.find((row) => row.kind === 'archived'))).toEqual([
      'O openConversation',
      '-',
      'U unarchiveConversation',
    ]);
    expect(idsOf(archivedRows.find((row) => row.kind === 'archivedGroup'))).toEqual([]);
  });
});
