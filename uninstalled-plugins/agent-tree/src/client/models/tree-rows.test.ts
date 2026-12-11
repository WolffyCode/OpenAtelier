import { hostIdSchema } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { agentIn, HOST, project, treeData } from './test-agents.ts';
import { archivedRowsOf, visibleRowsOf } from './tree-archived.ts';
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
import { searchTree } from './tree-search.ts';

function viewOf(projects: readonly TreeProject[], overrides: Partial<TreeView> = {}): TreeView {
  return {
    projects,
    collapsedKeys: [],
    expandedKeys: [],
    pinnedKeys: [],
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

describe('agent对话树的行', () => {
  test('新建的树：两个分区都空，各有一行空着的提示（「暂无项目」「暂无对话」）', () => {
    const rows = treeRowsOf(viewOf([]), treeData([]));
    expect(rows).toEqual([
      expect.objectContaining({ kind: 'section', section: 'projects' }),
      { kind: 'empty', key: `empty/${SECTION_KEYS.projects}`, parentKey: SECTION_KEYS.projects },
      expect.objectContaining({ kind: 'section', section: 'chats' }),
      { kind: 'empty', key: `empty/${SECTION_KEYS.chats}`, parentKey: SECTION_KEYS.chats },
    ]);
  });

  test('没有对话的项目下面一行「暂无对话」；对话都置顶了的项目下面什么都不写（需求 0168）', () => {
    const pinned = agentIn('docs', { title: '置顶的' });
    const rows = treeRowsOf(
      viewOf([REPO, DOCS], {
        pinnedKeys: [conversationKeyOf(pinned.hostId, pinned.agent.id)],
      }),
      treeData([pinned]),
    );
    const repoKey = projectKeyOf(REPO);
    expect(rows.filter((row) => row.kind === 'empty')).toEqual([
      { kind: 'empty', key: `empty/${repoKey}`, parentKey: repoKey },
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
    expect(rows[1]).toMatchObject({ name: 'repo', path: '/repo/repo' });
    expect(titlesOf(rows)).toEqual(['修登录', '随便聊']);
  });

  test('项目按树里的先后；目录记录到了用它的名字和路径', () => {
    const data = {
      ...treeData([]),
      workspaces: { [projectKeyOf(DOCS)]: { name: '文档', path: '/real/docs' } },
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

  test('归档了的对话不在列表里，列表最底下一行「已归档 N」；没有归档的不出这一行（需求 0168）', () => {
    const archived = agentIn('repo', { archivedAt: '2026-12-05T11:00:00.000Z' });
    const rows = visibleRowsOf({ ...viewOf([REPO]), archivedView: null }, treeData([archived]));
    expect(kindsOf(rows)).toEqual([
      'section',
      'project',
      'empty',
      'section',
      'empty',
      'archivedEntry',
    ]);
    expect(rows.at(-1)).toEqual({ kind: 'archivedEntry', key: 'archived/entry', count: 1 });
    const withoutArchived = visibleRowsOf(
      { ...viewOf([REPO]), archivedView: null },
      treeData([agentIn('repo')]),
    );
    expect(kindsOf(withoutArchived)).not.toContain('archivedEntry');
  });

  test('对话行带着它所在项目的路径，不带目录的对话没有', () => {
    const rows = treeRowsOf(
      viewOf([REPO]),
      treeData([agentIn('repo', { title: '修登录' }), agentIn('scratch')], ['scratch']),
    );
    const conversations = rows.filter((row) => row.kind === 'conversation');
    expect(conversations.map((row) => row.folderPath)).toEqual(['/repo/repo', null]);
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
      viewOf([REPO], { collapsedKeys: [projectKeyOf(REPO), SECTION_KEYS.chats] }),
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
      viewOf([REPO], { collapsedKeys: [SECTION_KEYS.projects] }),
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
      viewOf([REPO], { expandedKeys: [projectKeyOf(REPO)] }),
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
    const rows = treeRowsOf(viewOf([REPO], { expandedKeys: [projectKeyOf(REPO)] }), treeData(five));
    expect(kindsOf(rows).filter((kind) => kind === 'conversation')).toHaveLength(FIRST_SHOWN);
    expect(rows.some((row) => row.kind === 'showMore' || row.kind === 'showLess')).toBe(false);
  });
});

describe('置顶', () => {
  const pinnedOne = agentIn('repo', { title: '置顶的', minutesAgo: 30 });
  const pinnedTwo = agentIn('scratch', { title: '后置顶的', minutesAgo: 1 });
  const keyOf = (conversation: typeof pinnedOne) =>
    conversationKeyOf(conversation.hostId, conversation.agent.id);

  test('置顶的对话在最上面的「置顶」一组，按置顶的先后排；不在原来的地方', () => {
    const rows = treeRowsOf(
      viewOf([REPO], { pinnedKeys: [keyOf(pinnedOne), keyOf(pinnedTwo)] }),
      treeData([pinnedOne, pinnedTwo, agentIn('repo', { title: '没置顶的' })], ['scratch']),
    );
    expect(kindsOf(rows)).toEqual([
      'section',
      'conversation',
      'conversation',
      'section',
      'project',
      'conversation',
      'section',
      'empty',
    ]);
    expect(rows[0]).toMatchObject({ key: SECTION_KEYS.pinned, section: 'pinned' });
    expect(titlesOf(rows)).toEqual(['置顶的', '后置顶的', '没置顶的']);
    expect(rows[1]).toMatchObject({
      parentKey: SECTION_KEYS.pinned,
      isPinned: true,
      folderPath: '/repo/repo',
    });
    expect(rows[2]).toMatchObject({ isPinned: true, folderPath: null });
    expect(rows[5]).toMatchObject({ isPinned: false });
  });

  test('「置顶」不能收起；没有置顶的、置顶的不在这棵树里或者归档了时整组不出', () => {
    const archivedPin = agentIn('repo', { archivedAt: '2026-12-05T11:00:00.000Z' });
    const elsewhere = agentIn('other');
    const pinnedKeys = [keyOf(archivedPin), keyOf(elsewhere)];
    const rows = treeRowsOf(
      viewOf([REPO], { pinnedKeys, collapsedKeys: [SECTION_KEYS.pinned] }),
      treeData([archivedPin, elsewhere]),
    );
    expect(rows.some((row) => row.kind === 'section' && row.section === 'pinned')).toBe(false);
    const shown = treeRowsOf(
      viewOf([REPO], { pinnedKeys: [keyOf(pinnedOne)], collapsedKeys: [SECTION_KEYS.pinned] }),
      treeData([pinnedOne]),
    );
    expect(shown[0]).toMatchObject({ section: 'pinned', isCollapsed: false });
    expect(titlesOf(shown)).toEqual(['置顶的']);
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

describe('每个 CLI 的图标（需求 0134）', () => {
  test('列表、已归档视图、搜索结果的对话行都带着它的提供方 id，行首按它出图标', () => {
    const view = viewOf([project('repo')]);
    const data = treeData([
      agentIn('repo', { title: '用 codex 的', provider: 'codex' }),
      agentIn('repo', {
        title: '归档了的',
        provider: 'claude',
        archivedAt: '2026-12-05T11:00:00Z',
      }),
    ]);
    const conversation = treeRowsOf(view, data).find((row) => row.kind === 'conversation');
    const archived = archivedRowsOf(view, data, { scope: null, shownCount: 12 }).find(
      (row) => row.kind === 'archived',
    );
    const [hit] = searchTree(view, data, 'codex').groups.flatMap((group) => group.hits);
    expect(conversation).toMatchObject({ title: '用 codex 的', provider: 'codex' });
    expect(archived).toMatchObject({ title: '归档了的', provider: 'claude' });
    expect(hit).toMatchObject({ title: '用 codex 的', provider: 'codex' });
  });
});
