import { describe, expect, test } from 'vitest';
import { agentIn, HOST, project, treeData } from './test-agents.ts';
import { ARCHIVED_PAGE_SIZE, archivedRowsOf } from './tree-archived.ts';
import { conversationKeyOf, projectKeyOf, SECTION_KEYS, treeRowsOf } from './tree-rows.ts';

const VIEW = {
  projects: [project('app'), project('docs')],
  collapsedKeys: [],
  expandedKeys: [],
  selectedKey: null,
};

function archivedIn(workspace: string, title: string, archivedAt: string) {
  return agentIn(workspace, { title, archivedAt });
}

describe('已归档视图', () => {
  test('按位置分组：这棵树的项目按树里的先后，再是「对话」；组内新归档的在上；别的目录里的不出现', () => {
    const data = treeData(
      [
        archivedIn('docs', '文档旧', '2026-12-01T00:00:00Z'),
        archivedIn('app', '应用', '2026-12-02T00:00:00Z'),
        archivedIn('docs', '文档新', '2026-12-03T00:00:00Z'),
        archivedIn('loose', '随手问', '2026-12-04T00:00:00Z'),
        archivedIn('elsewhere', '别处的', '2026-12-05T00:00:00Z'),
        agentIn('app', { title: '没归档的' }),
      ],
      ['loose'],
    );
    const rows = archivedRowsOf(VIEW, data, { scope: null, shownCount: ARCHIVED_PAGE_SIZE });
    expect(rows.map((row) => (row.kind === 'archived' ? row.title : row.kind))).toEqual([
      'archivedGroup',
      '应用',
      'archivedGroup',
      '文档新',
      '文档旧',
      'archivedGroup',
      '随手问',
    ]);
    const groups = rows.filter((row) => row.kind === 'archivedGroup');
    expect(groups.map((row) => row.name)).toEqual(['app', 'docs', null]);
  });

  test('只看一处：按项目或「对话」分区的 key 筛', () => {
    const data = treeData(
      [
        archivedIn('app', '应用', '2026-12-02T00:00:00Z'),
        archivedIn('docs', '文档', '2026-12-03T00:00:00Z'),
      ],
      [],
    );
    const onlyDocs = archivedRowsOf(VIEW, data, {
      scope: projectKeyOf(project('docs')),
      shownCount: ARCHIVED_PAGE_SIZE,
    });
    expect(onlyDocs.filter((row) => row.kind === 'archived').map((row) => row.title)).toEqual([
      '文档',
    ]);
    expect(archivedRowsOf(VIEW, data, { scope: SECTION_KEYS.chats, shownCount: 12 })).toEqual([]);
  });

  test('一次列 12 个，多了最后一行「加载更多（还有 N 个）」；点了再列 12 个', () => {
    const many = Array.from({ length: 15 }, (_unused, index) =>
      archivedIn(
        'app',
        `第 ${index + 1} 个`,
        `2026-12-${String(index + 1).padStart(2, '0')}T00:00:00Z`,
      ),
    );
    const data = treeData(many, []);
    const first = archivedRowsOf(VIEW, data, { scope: null, shownCount: ARCHIVED_PAGE_SIZE });
    expect(first.filter((row) => row.kind === 'archived')).toHaveLength(12);
    expect(first.at(-1)).toMatchObject({ kind: 'loadMore', remaining: 3 });
    const all = archivedRowsOf(VIEW, data, { scope: null, shownCount: ARCHIVED_PAGE_SIZE * 2 });
    expect(all.filter((row) => row.kind === 'archived')).toHaveLength(15);
    expect(all.some((row) => row.kind === 'loadMore')).toBe(false);
  });

  test('列表最底下「已归档 N ›」只在这棵树看得见的有归档时出；项目、「对话」分区记着各自归档了几个', () => {
    const data = treeData(
      [
        agentIn('app', { title: '在做的' }),
        archivedIn('app', '应用', '2026-12-02T00:00:00Z'),
        archivedIn('loose', '随手问', '2026-12-04T00:00:00Z'),
        archivedIn('elsewhere', '别处的', '2026-12-05T00:00:00Z'),
      ],
      ['loose'],
    );
    const rows = treeRowsOf(VIEW, data);
    expect(rows.at(-1)).toEqual({ kind: 'archivedEntry', key: 'archived/entry', count: 2 });
    const app = rows.find((row) => row.kind === 'project' && row.name === 'app');
    expect(app).toMatchObject({ archivedCount: 1 });
    const chats = rows.find((row) => row.kind === 'section' && row.section === 'chats');
    expect(chats).toMatchObject({ archivedCount: 1 });
    const withoutArchived = treeRowsOf(VIEW, treeData([agentIn('app')], []));
    expect(withoutArchived.some((row) => row.kind === 'archivedEntry')).toBe(false);
  });

  test('归档了的对话的 key 跟列表上的一样：选中、打开按同一个认', () => {
    const archived = archivedIn('app', '应用', '2026-12-02T00:00:00Z');
    const rows = archivedRowsOf(VIEW, treeData([archived], []), { scope: null, shownCount: 12 });
    expect(rows[1]).toMatchObject({
      kind: 'archived',
      key: conversationKeyOf(HOST, archived.agent.id),
      archivedAt: '2026-12-02T00:00:00Z',
    });
  });
});
