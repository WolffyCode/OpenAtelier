import { AGENT_SCENE, agentIdSchema, z, type OpenService } from '@openatelier/sdk';
import {
  createRecordingClipboard,
  createRecordingFilePicker,
  createRecordingOpen,
  createTestModel,
  type TestServices,
} from '@openatelier/testkit';
import { describe, expect, test, vi } from 'vitest';
import { agentIn, agentLine, HOST, project, timelinePageOf, userLine } from './test-agents.ts';
import {
  fakeAgents,
  fakeConversations,
  fakeFs,
  fakeLocalHost,
  fakeWorkspaces,
} from './test-services.ts';
import { treeModel, withProjectAdded, withSentDraftsPlaced, type TreeState } from './tree.ts';
import { conversationKeyOf, projectKeyOf, SECTION_KEYS } from './tree-rows.ts';

const AGENT = agentIdSchema.parse('00000000-0000-4000-8000-0000000000aa');
const OTHER_AGENT = '00000000-0000-4000-8000-0000000000bb';
const CLIPBOARD_FAILURES = ['UNAVAILABLE', 'PERMISSION_DENIED', 'INTERNAL'] as const;

/** 建一棵树；没给的服务用默认的假服务：本机 host 还没连上过，对话列表、目录列表都是空的。 */
function createTree(services: TestServices = {}) {
  return createTestModel(
    treeModel,
    {},
    {
      hosts: fakeLocalHost(null).service,
      conversations: fakeConversations().service,
      workspaces: fakeWorkspaces().service,
      ...services,
    },
  );
}

/** 一棵连着本机 host、加了项目 repo 的树；对话列表由测试经 `conversations.setList` 摆。 */
async function treeWithRepo(agents: ReturnType<typeof fakeAgents>) {
  const conversations = fakeConversations();
  const repo = project('repo');
  const tree = await createTree({
    agents: agents.proxy,
    conversations: conversations.service,
    hosts: fakeLocalHost(HOST).service,
    workspaces: fakeWorkspaces({
      id: repo.workspaceId,
      path: repo.path,
      name: 'repo',
      kind: 'project',
    }).service,
  });
  await tree.dispatch('addProject', { path: repo.path });
  return { tree, conversations };
}

describe('agent对话树的模型', () => {
  test('新建的树是空的：没有项目、都展开、不在搜索', async () => {
    const tree = await createTree();
    expect(tree.getState()).toMatchObject({
      projects: [],
      collapsedKeys: [],
      expandedKeys: [],
      searchQuery: null,
      selectedKey: null,
      backend: { phase: 'starting' },
    });
  });

  test('收起、展开、显示更多都只记 key，同一个 key 不重复', async () => {
    const tree = await createTree();
    await tree.dispatch('setCollapsed', { key: SECTION_KEYS.chats, isCollapsed: true });
    await tree.dispatch('setCollapsed', { key: SECTION_KEYS.chats, isCollapsed: true });
    await tree.dispatch('setExpanded', { key: SECTION_KEYS.chats, isExpanded: true });
    expect(tree.getState().collapsedKeys).toEqual([SECTION_KEYS.chats]);
    expect(tree.getState().expandedKeys).toEqual([SECTION_KEYS.chats]);
    await tree.dispatch('setCollapsed', { key: SECTION_KEYS.chats, isCollapsed: false });
    await tree.dispatch('setExpanded', { key: SECTION_KEYS.chats, isExpanded: false });
    expect(tree.getState().collapsedKeys).toEqual([]);
    expect(tree.getState().expandedKeys).toEqual([]);
  });

  test('搜索：打开时是空的，改词，退出', async () => {
    const tree = await createTree();
    await tree.dispatch('openSearch', {});
    expect(tree.getState().searchQuery).toBe('');
    await tree.dispatch('setSearchQuery', { query: '登录' });
    await tree.dispatch('openSearch', {});
    expect(tree.getState().searchQuery).toBe('登录');
    await tree.dispatch('closeSearch', {});
    expect(tree.getState().searchQuery).toBeNull();
  });

  test('键盘走：空树上在两个分区标题之间走', async () => {
    const tree = await createTree();
    await tree.dispatch('moveSelection', { direction: 'next' });
    expect(tree.getState().selectedKey).toBe(SECTION_KEYS.projects);
    await tree.dispatch('moveSelection', { direction: 'next' });
    expect(tree.getState().selectedKey).toBe(SECTION_KEYS.chats);
    await tree.dispatch('select', { key: null });
    expect(tree.getState().selectedKey).toBeNull();
  });

  test('打开对话：选中这一行，经 ctx.open 打开到 agent对话框；⇧↩ 带上新开一张卡', async () => {
    const recording = createRecordingOpen();
    const tree = await createTree({ open: recording.open });
    await tree.dispatch('openConversation', { hostId: HOST, agentId: AGENT });
    await tree.dispatch('openConversation', {
      hostId: HOST,
      agentId: AGENT,
      placement: 'new-card',
    });
    expect(tree.getState().selectedKey).toBe(`conversation/${HOST}/${AGENT}`);
    expect(recording.requests).toEqual([
      { kind: AGENT_SCENE, target: { hostId: HOST, agentId: AGENT }, placement: undefined },
      { kind: AGENT_SCENE, target: { hostId: HOST, agentId: AGENT }, placement: 'new-card' },
    ]);
  });

  test('新对话不放项目：在本机 host 上建草稿、选中它，按跳转规则打开到 agent对话框，打开以后才放掉草稿', async () => {
    const conversations = fakeConversations();
    const releasedWhenOpening: number[] = [];
    const recording = createRecordingOpen(() =>
      releasedWhenOpening.push(conversations.releasedKeys.length),
    );
    const tree = await createTree({
      open: recording.open,
      conversations: conversations.service,
      hosts: fakeLocalHost(HOST).service,
    });
    await tree.dispatch('newConversation', {});
    expect(conversations.drafts).toEqual([{ hostId: HOST }]);
    const [draftKey] = conversations.releasedKeys;
    expect(draftKey).toBeDefined();
    expect(recording.requests).toEqual([{ kind: AGENT_SCENE, target: draftKey }]);
    expect(releasedWhenOpening).toEqual([0]);
    expect(tree.getState().selectedKey).toBe(
      conversationKeyOf(draftKey?.hostId ?? HOST, draftKey?.agentId ?? AGENT),
    );
  });

  test('新对话放进项目：在项目那台 host 上、带着项目的目录建草稿', async () => {
    const conversations = fakeConversations();
    const repo = project('repo');
    const tree = await createTree({
      open: createRecordingOpen().open,
      conversations: conversations.service,
      hosts: fakeLocalHost(HOST).service,
    });
    await tree.dispatch('newConversation', { hostId: repo.hostId, workspaceId: repo.workspaceId });
    expect(conversations.drafts).toEqual([{ hostId: repo.hostId, workspaceId: repo.workspaceId }]);
  });

  test('打开出错时照样放掉草稿，错误交给调用方', async () => {
    const conversations = fakeConversations();
    const failingOpen: OpenService = {
      ...createRecordingOpen().open,
      request: () => Promise.reject(new Error('认不出发起的页签')),
    };
    const tree = await createTree({
      open: failingOpen,
      conversations: conversations.service,
      hosts: fakeLocalHost(HOST).service,
    });
    await expect(tree.dispatch('newConversation', {})).rejects.toThrow('认不出发起的页签');
    expect(conversations.releasedKeys).toHaveLength(1);
  });

  test('本机 host 还没连上过：不建草稿，报错', async () => {
    const conversations = fakeConversations();
    const recording = createRecordingOpen();
    const tree = await createTree({
      open: recording.open,
      conversations: conversations.service,
      hosts: fakeLocalHost(null).service,
    });
    await expect(tree.dispatch('newConversation', {})).rejects.toThrow('本机 host 还没连上过');
    expect(conversations.drafts).toEqual([]);
    expect(recording.requests).toEqual([]);
  });

  test('立即重试：让本机 host 的连接马上重连', async () => {
    const hosts = fakeLocalHost(HOST);
    const tree = await createTree({ hosts: hosts.service });
    await tree.dispatch('retryConnection', {});
    expect(hosts.retried).toEqual([hosts.service.local()?.address]);
  });

  test('接上数据：本机 host 还没连上过是启动中；连上、列表到了变正常，对话跟着列表变', async () => {
    const hosts = fakeLocalHost(null);
    const conversations = fakeConversations();
    const tree = await createTree({ hosts: hosts.service, conversations: conversations.service });
    expect(tree.getState().backend).toEqual({ phase: 'starting' });
    expect(conversations.listLeases()).toBe(0);
    hosts.set({ hostId: HOST, state: 'online' });
    expect(conversations.listLeases()).toBe(1);
    expect(tree.getState().backend).toEqual({ phase: 'starting' });
    const conversation = agentIn('repo');
    conversations.setList({ isLoaded: true, agents: [conversation.agent] });
    expect(tree.getState().backend).toEqual({ phase: 'online' });
    expect(tree.getState().data.conversations).toEqual([conversation]);
  });

  test('断开：连不上、带下次重试的时刻，列表保留上次的对话；页签关掉放掉列表、退订目录和连接', async () => {
    const hosts = fakeLocalHost(HOST);
    const conversations = fakeConversations();
    const workspaces = fakeWorkspaces();
    const tree = await createTree({
      hosts: hosts.service,
      conversations: conversations.service,
      workspaces: workspaces.service,
    });
    const conversation = agentIn('repo');
    conversations.setList({ isLoaded: true, agents: [conversation.agent] });
    hosts.set({ state: 'offline', nextRetryAt: 1_765_000_000_000 });
    expect(tree.getState().backend).toEqual({ phase: 'offline', retryAt: 1_765_000_000_000 });
    expect(tree.getState().data.conversations).toEqual([conversation]);
    expect(workspaces.openWatches()).toBe(1);
    await tree.dispose();
    expect(conversations.listLeases()).toBe(0);
    expect(conversations.listSubscribers()).toBe(0);
    expect(workspaces.openWatches()).toBe(0);
    expect(hosts.subscribers()).toBe(0);
  });

  test('加进项目：加到最后、展开它和「项目」分区、选中并闪一下；已经在树里的不重复加', async () => {
    const tree = await createTree();
    const repo = project('repo');
    const docs = project('docs');
    const collapsed: TreeState = {
      ...tree.getState(),
      projects: [repo],
      collapsedKeys: [SECTION_KEYS.projects, projectKeyOf(docs), SECTION_KEYS.chats],
    };
    const added = withProjectAdded(collapsed, docs);
    expect(added.projects).toEqual([repo, docs]);
    expect(added.collapsedKeys).toEqual([SECTION_KEYS.chats]);
    expect(added.selectedKey).toBe(projectKeyOf(docs));
    expect(added.flashKey).toBe(projectKeyOf(docs));
    expect(withProjectAdded(added, docs).projects).toEqual([repo, docs]);
  });

  test('没给路径时弹文件选择器选本机 host 上的目录；取消就什么都不变', async () => {
    const picker = createRecordingFilePicker(null);
    const tree = await createTree({
      hosts: fakeLocalHost(HOST).service,
      filePicker: picker.filePicker,
    });
    const before = tree.getState();
    await tree.dispatch('addProject', {});
    expect(picker.picks).toEqual([
      expect.objectContaining({ hostId: HOST, mode: 'directory', disabled: [] }),
    ]);
    expect(tree.getState()).toEqual(before);
  });

  test('改名：进改名时选中这一行；去掉首尾空白后是空的、跟原来一样就不发；改了调 agents.rename，退出改名', async () => {
    const agents = fakeAgents();
    const conversations = fakeConversations();
    const tree = await createTree({
      agents: agents.proxy,
      conversations: conversations.service,
      hosts: fakeLocalHost(HOST).service,
    });
    const { agent } = agentIn('repo', { title: '旧标题' });
    conversations.setList({ isLoaded: true, agents: [agent] });
    const ref = { hostId: HOST, agentId: agent.id };
    const key = conversationKeyOf(HOST, agent.id);
    await tree.dispatch('startRename', ref);
    expect(tree.getState()).toMatchObject({ renamingKey: key, selectedKey: key });
    await tree.dispatch('renameConversation', { ...ref, title: '  旧标题 ' });
    await tree.dispatch('startRename', ref);
    await tree.dispatch('renameConversation', { ...ref, title: '   ' });
    expect(agents.calls).toEqual([]);
    await tree.dispatch('startRename', ref);
    await tree.dispatch('renameConversation', { ...ref, title: ' 新标题 ' });
    expect(agents.calls).toEqual([{ method: 'rename', input: { ...ref, title: '新标题' } }]);
    expect(tree.getState().renamingKey).toBeNull();
    await tree.dispatch('startRename', ref);
    await tree.dispatch('cancelRename', {});
    expect(tree.getState().renamingKey).toBeNull();
  });

  test('改名失败：退出改名，树顶上提示原因', async () => {
    const agents = fakeAgents({ rename: new Error('host 拒了') });
    const conversations = fakeConversations();
    const tree = await createTree({
      agents: agents.proxy,
      conversations: conversations.service,
      hosts: fakeLocalHost(HOST).service,
    });
    const { agent } = agentIn('repo', { title: '旧标题' });
    conversations.setList({ isLoaded: true, agents: [agent] });
    await tree.dispatch('renameConversation', { hostId: HOST, agentId: agent.id, title: '新标题' });
    expect(tree.getState().notice).toEqual({ kind: 'renameFailed', reason: 'host 拒了' });
    await tree.dispatch('dismissNotice', {});
    expect(tree.getState().notice).toBeNull();
  });

  test('归档没在跑的：直接归档，记下能撤销的那一个，选中挪到下一行；撤销调 agents.unarchive', async () => {
    const agents = fakeAgents();
    const conversations = fakeConversations();
    const tree = await createTree({
      agents: agents.proxy,
      conversations: conversations.service,
      hosts: fakeLocalHost(HOST).service,
    });
    const newer = agentIn('repo', { title: '新的', minutesAgo: 1 });
    const older = agentIn('repo', { title: '旧的', minutesAgo: 2 });
    conversations.setList({ isLoaded: true, agents: [newer.agent, older.agent] });
    const ref = { hostId: HOST, agentId: newer.agent.id };
    await tree.dispatch('select', { key: conversationKeyOf(HOST, newer.agent.id) });
    await tree.dispatch('archiveConversation', ref);
    expect(agents.calls).toEqual([{ method: 'archive', input: ref }]);
    expect(tree.getState().lastArchived).toEqual([{ ...ref, title: '新的' }]);
    expect(tree.getState().selectedKey).not.toBe(conversationKeyOf(HOST, newer.agent.id));
    await tree.dispatch('undoArchive', {});
    expect(agents.calls.at(-1)).toEqual({ method: 'unarchive', input: ref });
    expect(tree.getState().lastArchived).toBeNull();
  });

  test('归档在跑的：先等确认，取消什么都不发；确认才归档', async () => {
    const agents = fakeAgents();
    const conversations = fakeConversations();
    const tree = await createTree({
      agents: agents.proxy,
      conversations: conversations.service,
      hosts: fakeLocalHost(HOST).service,
    });
    const { agent } = agentIn('repo', { status: 'running', title: '在跑的' });
    conversations.setList({ isLoaded: true, agents: [agent] });
    const ref = { hostId: HOST, agentId: agent.id };
    await tree.dispatch('archiveConversation', ref);
    expect(tree.getState().pendingArchive).toEqual([ref]);
    await tree.dispatch('cancelArchive', {});
    expect(tree.getState().pendingArchive).toBeNull();
    expect(agents.calls).toEqual([]);
    await tree.dispatch('archiveConversation', ref);
    await tree.dispatch('confirmArchive', {});
    expect(agents.calls).toEqual([{ method: 'archive', input: ref }]);
    expect(tree.getState().pendingArchive).toBeNull();
  });

  test('归档失败：顶上提示原因，没有可撤销的', async () => {
    const agents = fakeAgents({ archive: new Error('host 拒了') });
    const conversations = fakeConversations();
    const tree = await createTree({
      agents: agents.proxy,
      conversations: conversations.service,
      hosts: fakeLocalHost(HOST).service,
    });
    const { agent } = agentIn('repo');
    conversations.setList({ isLoaded: true, agents: [agent] });
    await tree.dispatch('archiveConversation', { hostId: HOST, agentId: agent.id });
    expect(tree.getState().notice).toEqual({ kind: 'archiveFailed', reason: 'host 拒了' });
    expect(tree.getState().lastArchived).toBeNull();
  });

  test('已归档视图：进出、只看一处、加载更多；退出时选中进来的那一行（从顶上进来的不选）；跟搜索一次只开一个', async () => {
    const tree = await createTree();
    const repoKey = projectKeyOf(project('repo'));
    await tree.dispatch('openSearch', {});
    await tree.dispatch('openArchived', { scope: repoKey });
    expect(tree.getState()).toMatchObject({
      archivedView: { scope: repoKey, shownCount: 12 },
      searchQuery: null,
    });
    await tree.dispatch('showMoreArchived', {});
    expect(tree.getState().archivedView).toEqual({ scope: repoKey, shownCount: 24 });
    await tree.dispatch('closeArchived', {});
    expect(tree.getState()).toMatchObject({ archivedView: null, selectedKey: repoKey });
    await tree.dispatch('openArchived', { scope: null });
    await tree.dispatch('closeArchived', {});
    expect(tree.getState().selectedKey).toBeNull();
    await tree.dispatch('openArchived', { scope: null });
    await tree.dispatch('openSearch', {});
    expect(tree.getState()).toMatchObject({ archivedView: null, searchQuery: '' });
  });

  test('在已归档视图里恢复：调 agents.unarchive，选中挪到下一个；底部撤销的是它时撤销条收起', async () => {
    const agents = fakeAgents();
    const { tree, conversations } = await treeWithRepo(agents);
    const newer = agentIn('repo', { archivedAt: '2026-12-05T11:00:00Z' });
    const older = agentIn('repo', { archivedAt: '2026-12-04T11:00:00Z' });
    conversations.setList({ isLoaded: true, agents: [older.agent, newer.agent] });
    const ref = { hostId: HOST, agentId: newer.agent.id };
    await tree.dispatch('archiveConversation', ref);
    await tree.dispatch('openArchived', { scope: null });
    await tree.dispatch('moveSelection', { direction: 'next' });
    expect(tree.getState().selectedKey).toBe(conversationKeyOf(HOST, newer.agent.id));
    await tree.dispatch('unarchiveConversation', ref);
    expect(agents.calls.at(-1)).toEqual({ method: 'unarchive', input: ref });
    expect(tree.getState().selectedKey).toBe(conversationKeyOf(HOST, older.agent.id));
    expect(tree.getState().lastArchived).toBeNull();
  });

  test('恢复失败：顶上提示原因，选中不动', async () => {
    const agents = fakeAgents({ unarchive: new Error('host 拒了') });
    const tree = await createTree({ agents: agents.proxy });
    const key = conversationKeyOf(HOST, AGENT);
    await tree.dispatch('select', { key });
    await tree.dispatch('unarchiveConversation', { hostId: HOST, agentId: AGENT });
    expect(tree.getState().notice).toEqual({ kind: 'unarchiveFailed', reason: 'host 拒了' });
    expect(tree.getState().selectedKey).toBe(key);
  });

  test('存下来的有在不在已归档视图、只看哪一处，不存列到第几个；旧版存的升上来是不在已归档视图、没有置顶', async () => {
    const tree = await createTree();
    expect(tree.snapshot()).toMatchObject({ archivedView: null, pinnedKeys: [] });
    await tree.dispatch('openArchived', { scope: SECTION_KEYS.chats });
    await tree.dispatch('showMoreArchived', {});
    expect(tree.snapshot()).toMatchObject({ archivedView: { scope: SECTION_KEYS.chats } });
    const firstVersion = { projects: [], collapsedKeys: [], expandedKeys: [], searchQuery: null };
    expect(treeModel.migrate?.(firstVersion, 1)).toEqual({
      ...firstVersion,
      archivedView: null,
      pinnedKeys: [],
    });
    const secondVersion = { ...firstVersion, archivedView: { scope: SECTION_KEYS.chats } };
    expect(treeModel.migrate?.(secondVersion, 2)).toEqual({ ...secondVersion, pinnedKeys: [] });
    expect(() => treeModel.migrate?.(firstVersion, 0)).toThrow('认不出第 0 版');
  });

  test('移除只看着的那个项目：已归档视图改成看全部', async () => {
    const tree = await createTree();
    const repo = project('repo');
    await tree.dispatch('openArchived', { scope: projectKeyOf(repo) });
    await tree.dispatch('removeProject', { hostId: repo.hostId, workspaceId: repo.workspaceId });
    expect(tree.getState().archivedView).toBeNull();
  });

  test('移除项目连同它的收起、显示更多一起忘掉；全部收起、全部展开只动项目', async () => {
    const tree = await createTree();
    const repo = project('repo');
    await tree.dispatch('setCollapsed', { key: projectKeyOf(repo), isCollapsed: true });
    await tree.dispatch('setExpanded', { key: projectKeyOf(repo), isExpanded: true });
    await tree.dispatch('removeProject', { hostId: repo.hostId, workspaceId: repo.workspaceId });
    expect(tree.getState().collapsedKeys).toEqual([]);
    expect(tree.getState().expandedKeys).toEqual([]);
    await tree.dispatch('setCollapsed', { key: SECTION_KEYS.chats, isCollapsed: true });
    await tree.dispatch('setCollapsed', { key: SECTION_KEYS.projects, isCollapsed: true });
    await tree.dispatch('setProjectsCollapsed', { isCollapsed: false });
    expect(tree.getState().collapsedKeys).toEqual([SECTION_KEYS.chats]);
  });
});

function byText(left: string | undefined, right: string | undefined): number {
  return (left ?? '').localeCompare(right ?? '');
}

/** 一棵加了项目 repo 的树，项目里按给的顺序列着这几个对话（新的在上）。 */
async function treeWithConversations(
  agents: ReturnType<typeof fakeAgents>,
  fields: readonly Parameters<typeof agentIn>[1][],
) {
  const { tree, conversations } = await treeWithRepo(agents);
  const listed = fields.map((each, index) => agentIn('repo', { minutesAgo: index + 1, ...each }));
  conversations.setList({ isLoaded: true, agents: listed.map((each) => each.agent) });
  const keys = listed.map((each) => conversationKeyOf(HOST, each.agent.id));
  const refs = listed.map((each) => ({ hostId: HOST, agentId: each.agent.id }));
  return { tree, keys, refs };
}

describe('选几个对话一起归档', () => {
  test('进选择模式只选上那一个；点一下加上或去掉，⇧ 点按看得见的行连选；退出时都不动', async () => {
    const { tree, keys } = await treeWithConversations(fakeAgents(), [{}, {}, {}, {}]);
    const [first, second, third, fourth] = keys;
    await tree.dispatch('startSelection', { key: first ?? '' });
    expect(tree.getState().selection?.keys).toEqual([first]);
    await tree.dispatch('pressInSelection', { key: third ?? '', isRange: false });
    await tree.dispatch('pressInSelection', { key: first ?? '', isRange: false });
    expect(tree.getState().selection?.keys).toEqual([third]);
    await tree.dispatch('pressInSelection', { key: fourth ?? '', isRange: false });
    await tree.dispatch('pressInSelection', { key: second ?? '', isRange: true });
    const sortedKeys = () => (tree.getState().selection?.keys ?? []).toSorted(byText);
    expect(sortedKeys()).toEqual([second, third, fourth].toSorted(byText));
    await tree.dispatch('pressInSelection', { key: third ?? '', isRange: true });
    expect(sortedKeys()).toEqual([third, fourth].toSorted(byText));
    await tree.dispatch('exitSelection', {});
    expect(tree.getState().selection).toBeNull();
  });

  test('不在选择模式时 ⇧ 点进选择模式、只选上它；进搜索、已归档视图时退出选择模式', async () => {
    const { tree, keys } = await treeWithConversations(fakeAgents(), [{}, {}]);
    await tree.dispatch('pressInSelection', { key: keys[1] ?? '', isRange: true });
    expect(tree.getState().selection?.keys).toEqual([keys[1]]);
    await tree.dispatch('openSearch', {});
    expect(tree.getState().selection).toBeNull();
    await tree.dispatch('closeSearch', {});
    await tree.dispatch('startSelection', { key: keys[0] ?? '' });
    await tree.dispatch('openArchived', { scope: null });
    expect(tree.getState().selection).toBeNull();
  });

  test('归档选上的：都没在跑就按列表的先后一个个归档，退出选择模式，撤销全部恢复', async () => {
    const agents = fakeAgents();
    const { tree, keys, refs } = await treeWithConversations(agents, [
      { title: '一' },
      { title: '二' },
      { title: '三' },
    ]);
    await tree.dispatch('startSelection', { key: keys[2] ?? '' });
    await tree.dispatch('pressInSelection', { key: keys[0] ?? '', isRange: false });
    await tree.dispatch('archiveSelected', {});
    expect(agents.calls).toEqual([
      { method: 'archive', input: refs[0] },
      { method: 'archive', input: refs[2] },
    ]);
    expect(tree.getState().selection).toBeNull();
    expect(tree.getState().lastArchived).toEqual([
      { ...refs[0], title: '一' },
      { ...refs[2], title: '三' },
    ]);
    await tree.dispatch('undoArchive', {});
    expect(agents.calls.slice(-2)).toEqual([
      { method: 'unarchive', input: refs[0] },
      { method: 'unarchive', input: refs[2] },
    ]);
    expect(tree.getState().lastArchived).toBeNull();
  });

  test('选上的里有在跑的先等确认：取消回到选择模式、选的不动；确认才归档', async () => {
    const agents = fakeAgents();
    const { tree, keys, refs } = await treeWithConversations(agents, [{ status: 'running' }, {}]);
    await tree.dispatch('startSelection', { key: keys[0] ?? '' });
    await tree.dispatch('pressInSelection', { key: keys[1] ?? '', isRange: false });
    await tree.dispatch('archiveSelected', {});
    expect(tree.getState().pendingArchive).toEqual(refs);
    await tree.dispatch('cancelArchive', {});
    expect(tree.getState().pendingArchive).toBeNull();
    expect(tree.getState().selection?.keys).toEqual([keys[0], keys[1]]);
    expect(agents.calls).toEqual([]);
    await tree.dispatch('archiveSelected', {});
    await tree.dispatch('confirmArchive', {});
    expect(agents.calls.map((call) => call.input)).toEqual(refs);
    expect(tree.getState().selection).toBeNull();
  });

  test('别处归档了、不在列表里的不去归档；一个没成就提示原因，撤销只恢复成了的', async () => {
    const agents = fakeAgents();
    const { tree, keys, refs } = await treeWithConversations(agents, [{}, {}]);
    await tree.dispatch('startSelection', { key: keys[0] ?? '' });
    await tree.dispatch('pressInSelection', { key: keys[1] ?? '', isRange: false });
    await tree.dispatch('pressInSelection', { key: 'conversation/host-1/gone', isRange: false });
    await tree.dispatch('archiveSelected', {});
    expect(agents.calls.map((call) => call.input)).toEqual(refs);

    const failing = fakeAgents({ archive: new Error('host 拒了') });
    const other = await treeWithConversations(failing, [{}]);
    await other.tree.dispatch('startSelection', { key: other.keys[0] ?? '' });
    await other.tree.dispatch('archiveSelected', {});
    expect(other.tree.getState().notice).toEqual({ kind: 'archiveFailed', reason: 'host 拒了' });
    expect(other.tree.getState().lastArchived).toBeNull();
  });
});

describe('置顶、标为已读', () => {
  test('置顶加到最后、同一个不重复；取消置顶、全部取消置顶；存下来，重开还在', async () => {
    const tree = await createTree();
    const first = { hostId: HOST, agentId: AGENT };
    const second = { hostId: HOST, agentId: agentIdSchema.parse(OTHER_AGENT) };
    await tree.dispatch('setPinned', { ...first, isPinned: true });
    await tree.dispatch('setPinned', { ...second, isPinned: true });
    await tree.dispatch('setPinned', { ...first, isPinned: true });
    const firstKey = conversationKeyOf(HOST, first.agentId);
    const secondKey = conversationKeyOf(HOST, second.agentId);
    expect(tree.getState().pinnedKeys).toEqual([firstKey, secondKey]);
    expect(tree.snapshot()).toMatchObject({ pinnedKeys: [firstKey, secondKey] });
    await tree.dispatch('setPinned', { ...first, isPinned: false });
    expect(tree.getState().pinnedKeys).toEqual([secondKey]);
    await tree.dispatch('unpinAll', {});
    expect(tree.getState().pinnedKeys).toEqual([]);
  });

  test('标为已读调 agents.clearAttention；项目全部标为已读只标跑完了没看、出错了没看的', async () => {
    const agents = fakeAgents();
    const conversations = fakeConversations();
    const tree = await createTree({
      agents: agents.proxy,
      conversations: conversations.service,
      hosts: fakeLocalHost(HOST).service,
    });
    const unseen = agentIn('repo', { requiresAttention: true, attentionReason: 'finished' });
    const failed = agentIn('repo', { requiresAttention: true, attentionReason: 'error' });
    const asking = agentIn('repo', { requiresAttention: true, attentionReason: 'permission' });
    const elsewhere = agentIn('docs', { requiresAttention: true, attentionReason: 'finished' });
    const agentsInList = [unseen, failed, asking, agentIn('repo'), elsewhere].map(
      (each) => each.agent,
    );
    conversations.setList({ isLoaded: true, agents: agentsInList });
    await tree.dispatch('markRead', { hostId: HOST, agentId: elsewhere.agent.id });
    const repo = project('repo');
    await tree.dispatch('markProjectRead', { hostId: HOST, workspaceId: repo.workspaceId });
    expect(agents.calls).toEqual([
      { method: 'clearAttention', input: { hostId: HOST, agentId: elsewhere.agent.id } },
      { method: 'clearAttention', input: { hostId: HOST, agentId: unseen.agent.id } },
      { method: 'clearAttention', input: { hostId: HOST, agentId: failed.agent.id } },
    ]);
  });

  test('标为已读失败：顶上提示原因', async () => {
    const agents = fakeAgents({ clearAttention: new Error('host 拒了') });
    const tree = await createTree({ agents: agents.proxy });
    await tree.dispatch('markRead', { hostId: HOST, agentId: AGENT });
    expect(tree.getState().notice).toEqual({ kind: 'markReadFailed', reason: 'host 拒了' });
  });

  test('标为未读交给后台（需求 0159）；后台不让标时顶上提示原因', async () => {
    const agents = fakeAgents();
    const tree = await createTree({ agents: agents.proxy });
    await tree.dispatch('markUnread', { hostId: HOST, agentId: AGENT });
    expect(agents.calls).toEqual([
      { method: 'markUnread', input: { hostId: HOST, agentId: AGENT } },
    ]);
    const refusing = fakeAgents({ markUnread: new Error('这个对话现在不能标为未读') });
    const refused = await createTree({ agents: refusing.proxy });
    await refused.dispatch('markUnread', { hostId: HOST, agentId: AGENT });
    expect(refused.getState().notice).toEqual({
      kind: 'markUnreadFailed',
      reason: '这个对话现在不能标为未读',
    });
  });
});

describe('导出为 Markdown（需求 0160）', () => {
  // 两页历史，页按整回合分：前一页你问、它答，后一页你再问
  const timeline = [
    timelinePageOf([userLine(1, '第一个问题'), agentLine(2, '第一个回答')], false),
    timelinePageOf([userLine(3, '第二个问题')], true),
  ];

  async function exportingTree(picked: string | null, files = fakeFs()) {
    const agents = fakeAgents({}, timeline);
    const picker = createRecordingFilePicker(
      picked === null ? null : { hostId: HOST, paths: [picked] },
    );
    const conversations = fakeConversations();
    const repo = project('repo');
    const tree = await createTree({
      agents: agents.proxy,
      conversations: conversations.service,
      hosts: fakeLocalHost(HOST).service,
      workspaces: fakeWorkspaces({
        id: repo.workspaceId,
        path: repo.path,
        name: 'repo',
        kind: 'project',
      }).service,
      fs: files.service,
      filePicker: picker.filePicker,
    });
    await tree.dispatch('addProject', { path: repo.path });
    const conversation = agentIn('repo', {
      title: '修 登录/注册',
      model: 'opus',
      provider: 'claude',
    });
    conversations.setList({ isLoaded: true, agents: [conversation.agent] });
    const ref = { hostId: HOST, agentId: conversation.agent.id };
    return { tree, agents, files, picker, conversation, ref };
  }

  test('先选本机上的目录，再从最后一页往前拉全部历史，写成「标题.md」、重名换名不覆盖；写好了顶上说写在哪', async () => {
    const { tree, agents, files, picker, conversation, ref } =
      await exportingTree('/data/tester/out');
    await tree.dispatch('exportMarkdown', { ...ref, locale: 'zh-CN' });
    expect(picker.picks).toEqual([
      expect.objectContaining({ hostId: HOST, lockHost: true, mode: 'directory' }),
    ]);
    const fetched = agents.calls.filter(({ method }) => method === 'fetchTimeline');
    expect(fetched.map(({ input }) => input)).toEqual([
      expect.objectContaining({ ...ref, direction: 'tail' }),
      expect.objectContaining({ ...ref, direction: 'before', cursor: timeline[1]?.start }),
    ]);
    const [created] = files.calls;
    expect(created).toEqual({
      method: 'createFile',
      input: expect.objectContaining({
        hostId: HOST,
        parent: '/data/tester/out',
        name: '修 登录 注册.md',
        onConflict: 'keepBoth',
      }),
    });
    const { text } = z.object({ text: z.string() }).parse(created?.input);
    expect(text).toContain(`# 修 登录/注册\n\n- 对话 ID：\`${conversation.agent.id}\``);
    expect(text.indexOf('第一个问题')).toBeLessThan(text.indexOf('第一个回答'));
    expect(text.indexOf('第一个回答')).toBeLessThan(text.indexOf('第二个问题'));
    expect(tree.getState().notice).toEqual({
      kind: 'exported',
      path: '/data/tester/out/修 登录 注册.md',
    });
  });

  test('没选目录就什么都不做；写不进去时顶上说没能导出和原因', async () => {
    const cancelled = await exportingTree(null);
    await cancelled.tree.dispatch('exportMarkdown', { ...cancelled.ref, locale: 'en' });
    expect(cancelled.agents.calls).toEqual([]);
    expect(cancelled.files.calls).toEqual([]);
    expect(cancelled.tree.getState().notice).toBeNull();
    const failing = await exportingTree('/data/tester/out', fakeFs(new Error('没有权限')));
    await failing.tree.dispatch('exportMarkdown', { ...failing.ref, locale: 'en' });
    expect(failing.tree.getState().notice).toEqual({ kind: 'exportFailed', reason: '没有权限' });
  });
});

describe('分叉、在访达中显示、拷贝', () => {
  test('分叉：拿着这个对话分叉出一份草稿，分完放掉这个对话；选中草稿、在 agent对话框里打开，打开后放手', async () => {
    const conversations = fakeConversations();
    const recording = createRecordingOpen();
    const tree = await createTree({
      open: recording.open,
      conversations: conversations.service,
      hosts: fakeLocalHost(HOST).service,
    });
    await tree.dispatch('forkConversation', { hostId: HOST, agentId: AGENT });
    expect(conversations.forked).toEqual([{ hostId: HOST, agentId: AGENT }]);
    const [draftKey] = conversations.forkDrafts;
    expect(recording.requests).toEqual([{ kind: AGENT_SCENE, target: draftKey }]);
    expect(tree.getState().selectedKey).toBe(
      conversationKeyOf(draftKey?.hostId ?? HOST, draftKey?.agentId ?? AGENT),
    );
    expect(conversations.releasedKeys).toEqual([{ hostId: HOST, agentId: AGENT }, draftKey]);
  });

  test('分叉的那个对话取不到（不在了）：不分叉，顶上提示原因，放掉拿着的对话', async () => {
    const conversations = fakeConversations({ missing: [AGENT] });
    const tree = await createTree({ conversations: conversations.service });
    await tree.dispatch('forkConversation', { hostId: HOST, agentId: AGENT });
    expect(conversations.forked).toEqual([]);
    expect(tree.getState().notice).toMatchObject({ kind: 'forkFailed' });
    expect(conversations.releasedKeys).toEqual([{ hostId: HOST, agentId: AGENT }]);
  });

  test('分叉失败：顶上提示原因，放掉拿着的对话', async () => {
    const conversations = fakeConversations({ forkFailure: new Error('取不到历史') });
    const tree = await createTree({ conversations: conversations.service });
    await tree.dispatch('forkConversation', { hostId: HOST, agentId: AGENT });
    expect(tree.getState().notice).toEqual({ kind: 'forkFailed', reason: '取不到历史' });
    expect(conversations.releasedKeys).toEqual([{ hostId: HOST, agentId: AGENT }]);
  });

  test('在访达中显示调 fs.reveal；没做成时顶上提示原因', async () => {
    const files = fakeFs();
    const tree = await createTree({ fs: files.service });
    await tree.dispatch('revealFolder', { hostId: HOST, path: '/repo/repo' });
    expect(files.calls).toEqual([
      { method: 'reveal', input: { hostId: HOST, path: '/repo/repo' } },
    ]);
    const failing = fakeFs(new Error('这台电脑暂时不能在访达中显示'));
    const failingTree = await createTree({ fs: failing.service });
    await failingTree.dispatch('revealFolder', { hostId: HOST, path: '/repo/repo' });
    expect(failingTree.getState().notice).toEqual({
      kind: 'revealFailed',
      reason: '这台电脑暂时不能在访达中显示',
    });
  });

  test('拷贝：把菜单项带的字原样写进剪贴板，顶上原来的提示不动', async () => {
    const recording = createRecordingClipboard();
    const failing = fakeFs(new Error('这台电脑暂时不能在访达中显示'));
    const tree = await createTree({ clipboard: recording.clipboard, fs: failing.service });
    await tree.dispatch('revealFolder', { hostId: HOST, path: '/repo/repo' });
    const revealNotice = tree.getState().notice;
    expect(revealNotice).toMatchObject({ kind: 'revealFailed' });
    await tree.dispatch('copyText', { text: AGENT });
    await tree.dispatch('copyText', { text: '/repo/repo' });
    expect(recording.writes).toEqual([AGENT, '/repo/repo']);
    expect(tree.getState().notice).toEqual(revealNotice);
  });

  test.each(CLIPBOARD_FAILURES)(
    '拷不进剪贴板（%s）：顶上按失败码说原因，再拷一次照样写，提示留着',
    async (code) => {
      const recording = createRecordingClipboard();
      const tree = await createTree({ clipboard: recording.clipboard });
      recording.failNext(code);
      await tree.dispatch('copyText', { text: AGENT });
      expect(tree.getState().notice).toEqual({ kind: 'copyFailed', failure: code });
      await tree.dispatch('copyText', { text: AGENT });
      expect(recording.writes).toEqual([AGENT, AGENT]);
      // 再拷成功了也不清这条提示，跟 agent对话树别的提示一样点「知道了」才关（需求 0123「已定的默认」）
      expect(tree.getState().notice).toEqual({ kind: 'copyFailed', failure: code });
    },
  );

  test('拷贝时出的不是剪贴板的失败（编程错误）：照常抛出，不当成拷不进', async () => {
    const recording = createRecordingClipboard();
    const tree = await createTree({ clipboard: recording.clipboard });
    vi.spyOn(recording.clipboard, 'writeText').mockRejectedValueOnce(new TypeError('坏了'));
    await expect(tree.dispatch('copyText', { text: AGENT })).rejects.toThrow('坏了');
    expect(tree.getState().notice).toBeNull();
  });
});

describe('从这棵树开出去的新对话', () => {
  const opened = agentIn('picked');
  const openedKey = conversationKeyOf(opened.hostId, opened.agent.id);
  const placeKey = projectKeyOf({ hostId: HOST, workspaceId: opened.agent.workspaceId });
  const place = { name: 'picked', path: opened.agent.cwd };

  async function treeWith(openedDraftKeys: readonly string[]): Promise<TreeState> {
    const tree = await createTree();
    const data = {
      ...tree.getState().data,
      conversations: [opened],
      workspaces: { [placeKey]: place },
    };
    return { ...tree.getState(), openedDraftKeys, selectedKey: openedKey, data };
  }

  test('建出来时目录不在树里就加上，选中的还是那个对话；已经在的不重复加', async () => {
    const placed = withSentDraftsPlaced(await treeWith([openedKey]));
    expect(placed.projects.map((each) => each.path)).toEqual([place.path]);
    expect(placed.selectedKey).toBe(openedKey);
    expect(placed.openedDraftKeys).toEqual([]);
    const again = withSentDraftsPlaced({ ...placed, openedDraftKeys: [openedKey] });
    expect(again.projects).toHaveLength(1);
  });

  test('别处开的对话、不带目录的对话不加', async () => {
    expect(withSentDraftsPlaced(await treeWith([])).projects).toEqual([]);
    const state = await treeWith([openedKey]);
    const chatOnly = { ...state, data: { ...state.data, chatWorkspaceKeys: [placeKey] } };
    expect(withSentDraftsPlaced(chatOnly)).toMatchObject({ projects: [], openedDraftKeys: [] });
  });

  test('目录列表还没推到：先记着，等到了再加', async () => {
    const state = await treeWith([openedKey]);
    const early = withSentDraftsPlaced({ ...state, data: { ...state.data, workspaces: {} } });
    expect(early).toMatchObject({ projects: [], openedDraftKeys: [openedKey] });
    expect(withSentDraftsPlaced({ ...early, data: state.data }).projects).toHaveLength(1);
  });

  test('开新对话时记下它', async () => {
    const tree = await createTree({
      open: createRecordingOpen().open,
      conversations: fakeConversations().service,
      hosts: fakeLocalHost(HOST).service,
    });
    await tree.dispatch('newConversation', {});
    expect(tree.getState().openedDraftKeys).toEqual([tree.getState().selectedKey]);
  });
});
