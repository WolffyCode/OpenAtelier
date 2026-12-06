import { describe, expect, test } from 'vitest';
import { agentIn, project, treeData } from './test-agents.ts';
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
});
