import { hostIdSchema } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { agentIn, HOST, project, treeData } from './test-agents.ts';
import {
  conversationKeyOf,
  FIRST_SHOWN,
  projectKeyOf,
  SECTION_KEYS,
  treeRowsOf,
  type TreeProject,
  type TreeRow,
  type TreeView,
} from './tree-rows.ts';

function viewOf(projects: readonly TreeProject[], overrides: Partial<TreeView> = {}): TreeView {
  return {
    projects,
    collapsedKeys: new Set(),
    expandedKeys: new Set(),
    selectedKey: null,
    ...overrides,
  };
}

function kindsOf(rows: readonly TreeRow[]): string[] {
  return rows.map((row) => row.kind);
}

function titlesOf(rows: readonly TreeRow[]): (string | null)[] {
  return rows.flatMap((row) => (row.kind === 'conversation' ? [row.title] : []));
}

const REPO = project('repo');
const DOCS = project('docs');

describe('对话树的行', () => {
  test('新建的树：两个分区都空，各有一行「暂时为空」', () => {
    const rows = treeRowsOf(viewOf([]), treeData([]));
    expect(rows).toEqual([
      expect.objectContaining({ kind: 'section', section: 'projects', isEmpty: true }),
      { kind: 'empty', key: `empty/${SECTION_KEYS.projects}`, parentKey: SECTION_KEYS.projects },
      expect.objectContaining({ kind: 'section', section: 'chats', isEmpty: true }),
      { kind: 'empty', key: `empty/${SECTION_KEYS.chats}`, parentKey: SECTION_KEYS.chats },
    ]);
  });

  test('带目录的对话在它的项目下，私有目录里的在「对话」分区，别的目录里的不出现', () => {
    const rows = treeRowsOf(
      viewOf([REPO]),
      treeData(
        [
          agentIn('repo', { title: '修登录' }),
          agentIn('scratch', { title: '随便聊' }),
          agentIn('other', { title: '别的树的' }),
        ],
        ['scratch'],
      ),
    );
    expect(kindsOf(rows)).toEqual([
      'section',
      'project',
      'conversation',
      'section',
      'conversation',
    ]);
    expect(rows[1]).toMatchObject({ name: 'repo', path: '/repo/repo', conversationCount: 1 });
    expect(titlesOf(rows)).toEqual(['修登录', '随便聊']);
  });

  test('项目按树里的先后；目录记录到了用它的名字和路径', () => {
    const data = {
      ...treeData([]),
      workspaces: new Map([[projectKeyOf(DOCS), { name: '文档', path: '/real/docs' }]]),
    };
    const rows = treeRowsOf(viewOf([DOCS, REPO]), data);
    const projects = rows.filter((row) => row.kind === 'project');
    expect(projects.map((row) => [row.name, row.path])).toEqual([
      ['文档', '/real/docs'],
      ['repo', '/repo/repo'],
    ]);
  });

  test('同一处按最后一次发消息的时间排，新的在上；没发过消息的按创建时间', () => {
    const neverSent = agentIn('repo', { title: '刚建的', minutesAgo: 3 });
    const rows = treeRowsOf(
      viewOf([REPO]),
      treeData([
        agentIn('repo', { title: '十分钟前', minutesAgo: 10 }),
        { ...neverSent, agent: { ...neverSent.agent, lastUserMessageAt: null } },
        agentIn('repo', { title: '一分钟前', minutesAgo: 1 }),
      ]),
    );
    expect(titlesOf(rows)).toEqual(['一分钟前', '刚建的', '十分钟前']);
  });

  test('归档了的对话不出现', () => {
    const rows = treeRowsOf(
      viewOf([REPO]),
      treeData([agentIn('repo', { archivedAt: '2026-12-05T11:00:00.000Z' })]),
    );
    expect(kindsOf(rows)).toEqual(['section', 'project', 'section', 'empty']);
  });

  test('收起的项目、分区不往下展开，标题上是里面最要紧的状态', () => {
    const data = treeData(
      [
        agentIn('repo', { status: 'running' }),
        agentIn('repo', { requiresAttention: true, attentionReason: 'finished' }),
        agentIn('scratch', { requiresAttention: true, attentionReason: 'error' }),
      ],
      ['scratch'],
    );
    const rows = treeRowsOf(
      viewOf([REPO], { collapsedKeys: new Set([projectKeyOf(REPO), SECTION_KEYS.chats]) }),
      data,
    );
    expect(rows).toEqual([
      expect.objectContaining({ kind: 'section', section: 'projects', state: 'running' }),
      expect.objectContaining({ kind: 'project', isCollapsed: true, state: 'running' }),
      expect.objectContaining({
        kind: 'section',
        section: 'chats',
        isCollapsed: true,
        state: 'failed',
      }),
    ]);
  });

  test('收起的「项目」分区连项目一起藏起来', () => {
    const rows = treeRowsOf(
      viewOf([REPO], { collapsedKeys: new Set([SECTION_KEYS.projects]) }),
      treeData([agentIn('repo')]),
    );
    expect(kindsOf(rows)).toEqual(['section', 'section', 'empty']);
  });
});

describe('显示更多', () => {
  const MANY = FIRST_SHOWN + 3;

  function manyIn(workspace: string, overrides: Parameters<typeof agentIn>[1][] = []) {
    return Array.from({ length: MANY }, (_, index) =>
      agentIn(workspace, {
        title: `第 ${index + 1} 新`,
        minutesAgo: index + 1,
        ...overrides[index],
      }),
    );
  }

  test('超过 5 个时先列最新的 5 个，其余收进「显示更多（还有 N 个）」', () => {
    const rows = treeRowsOf(viewOf([REPO]), treeData(manyIn('repo')));
    expect(titlesOf(rows)).toEqual(['第 1 新', '第 2 新', '第 3 新', '第 4 新', '第 5 新']);
    expect(rows.at(-3)).toEqual({
      kind: 'showMore',
      key: `more/${projectKeyOf(REPO)}`,
      parentKey: projectKeyOf(REPO),
      hiddenCount: 3,
    });
  });

  test('要用户看的、选中的那一行也列出来，不算进收起的', () => {
    const conversations = manyIn('repo', [
      {},
      {},
      {},
      {},
      {},
      { status: 'running' },
      {},
      { pendingPermissions: [{ id: 'r', provider: 'claude', name: 'Bash', kind: 'tool' }] },
    ]);
    const selected = conversations[6];
    if (selected === undefined) {
      throw new Error('少了对话');
    }
    const rows = treeRowsOf(
      viewOf([REPO], { selectedKey: conversationKeyOf(HOST, selected.agent.id) }),
      treeData(conversations),
    );
    expect(titlesOf(rows)).toEqual([
      '第 1 新',
      '第 2 新',
      '第 3 新',
      '第 4 新',
      '第 5 新',
      '第 6 新',
      '第 7 新',
      '第 8 新',
    ]);
    expect(rows.some((row) => row.kind === 'showMore')).toBe(false);
  });

  test('点过「显示更多」的那一处全列，最后一行是「收起」；别处照旧', () => {
    const rows = treeRowsOf(
      viewOf([REPO], { expandedKeys: new Set([projectKeyOf(REPO)]) }),
      treeData([...manyIn('repo'), ...manyIn('scratch')], ['scratch']),
    );
    const repoRows = rows.filter(
      (row) => 'parentKey' in row && row.parentKey === projectKeyOf(REPO),
    );
    expect(repoRows).toHaveLength(MANY + 1);
    expect(repoRows.at(-1)).toMatchObject({ kind: 'showLess' });
    expect(rows.at(-1)).toMatchObject({ kind: 'showMore', parentKey: SECTION_KEYS.chats });
  });

  test('刚好 5 个时全列，不出「显示更多」也不出「收起」', () => {
    const five = Array.from({ length: FIRST_SHOWN }, () => agentIn('repo'));
    const rows = treeRowsOf(
      viewOf([REPO], { expandedKeys: new Set([projectKeyOf(REPO)]) }),
      treeData(five),
    );
    expect(kindsOf(rows).filter((kind) => kind === 'conversation')).toHaveLength(FIRST_SHOWN);
    expect(rows.some((row) => row.kind === 'showMore' || row.kind === 'showLess')).toBe(false);
  });
});

describe('多台 host', () => {
  test('两台 host 上 id 一样的目录各算各的：别的 host 上的对话不进这个项目', () => {
    const fromOtherHost = {
      ...agentIn('repo', { title: '另一台的' }),
      hostId: hostIdSchema.parse('host-2'),
    };
    const rows = treeRowsOf(
      viewOf([REPO]),
      treeData([agentIn('repo', { title: '这一台的' }), fromOtherHost]),
    );
    expect(titlesOf(rows)).toEqual(['这一台的']);
  });
});
