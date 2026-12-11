import {
  workspaceSchema,
  type Clipboard,
  type ClipboardErrorCode,
  type Conversation,
  type PermissionRequest,
  type PickResult,
  type Place,
} from '@openatelier/sdk';
import {
  createRecordingClipboard,
  createRecordingFilePicker,
  createRecordingOpen,
  createTestChatRenderers,
  createTestModel,
} from '@openatelier/testkit';
import { describe, expect, test } from 'vitest';
import { chatModel } from './chat.ts';
import { sessionInfoOf } from './chat-session.ts';
import {
  agentOf,
  conversationOf,
  providersOf,
  TEST_AGENT_ID,
  TEST_HOME,
  TEST_HOST,
  TEST_WORKSPACE,
} from './chat-test-data.ts';
import {
  createFakeAgents,
  createFakeConversations,
  createFakeFs,
  createFakeHosts,
  createFakeWorkspaces,
  onlineConnection,
} from './chat-test-services.ts';

const PARAMS = { hostId: TEST_HOST, agentId: TEST_AGENT_ID };
const EMPTY_DRAFT = { text: '', images: [], attachments: [], workspaceId: null, choice: null };
const REQUEST: PermissionRequest = { id: 'req-1', provider: 'claude', name: 'Bash', kind: 'tool' };

interface Setup {
  readonly conversation?: Conversation;
  readonly recentAgents?: Parameters<typeof createFakeConversations>[1];
  readonly providers?: ReturnType<typeof providersOf>;
  readonly failures?: Parameters<typeof createFakeAgents>[0]['failures'];
  readonly picked?: PickResult;
  readonly clipboard?: Clipboard;
  /** 不给是打开测试里的那个对话。 */
  readonly params?: Record<string, string>;
  /** 左栏的个人收藏；不给就是只有主目录。 */
  readonly favorites?: readonly Place[];
  /** 跟另一张卡共用同一份假的共享对话数据；给了 `conversation`、`recentAgents` 就不看。 */
  readonly conversations?: ReturnType<typeof createFakeConversations>;
}

const NOTES = workspaceSchema.parse({
  id: 'ws-notes',
  path: `${TEST_HOME}/notes`,
  name: 'notes',
  kind: 'project',
});

// 一张 agent对话框的模型，接上假的共享对话数据、连接、对话服务和真的渲染器登记表
async function startChat(setup: Setup = {}) {
  const conversations =
    setup.conversations ??
    createFakeConversations(
      setup.conversation ?? conversationOf({ agent: agentOf() }),
      setup.recentAgents ?? [],
    );
  const hosts = createFakeHosts(onlineConnection());
  const agents = createFakeAgents({
    listProviders: { providers: setup.providers ?? providersOf() },
    ...(setup.failures === undefined ? {} : { failures: setup.failures }),
  });
  const filePicker = createRecordingFilePicker(setup.picked ?? null);
  const recordingClipboard = createRecordingClipboard();
  const model = await createTestModel(chatModel, setup.params ?? PARAMS, {
    clipboard: setup.clipboard ?? recordingClipboard.clipboard,
    conversations: conversations.service,
    hosts: hosts.hosts,
    agents: agents.proxy,
    workspaces: createFakeWorkspaces([NOTES]),
    fs: createFakeFs(setup.favorites),
    filePicker: filePicker.filePicker,
    open: createRecordingOpen().open,
    chatRenderers: createTestChatRenderers().registry,
  });
  // 等 CLI 列表那次调用回来
  await Promise.resolve();
  return { model, conversations, hosts, agents, filePicker, clipboard: recordingClipboard };
}

function draftConversation(): Conversation {
  return conversationOf({ phase: 'draft', draft: EMPTY_DRAFT });
}

/** 从新页签宫格里加的：params 是 {}，宫格建页签时外壳给的（需求 0127）。 */
function startFromGrid() {
  return startChat({ conversation: draftConversation(), params: {} });
}

describe('agent对话框的模型', () => {
  test('建好时拿一份摘要引用；看得见时换成要全文的，看不见时放回；关掉时都放手', async () => {
    const { model, conversations } = await startChat();
    expect(conversations.leases).toEqual([{ isFull: false, isReleased: false }]);
    model.activate();
    expect(conversations.leases.at(-1)).toEqual({ isFull: true, isReleased: false });
    model.deactivate();
    expect(conversations.leases.at(-1)?.isReleased).toBe(true);
    await model.dispose();
    expect(conversations.leases.every((lease) => lease.isReleased)).toBe(true);
  });

  test('共享的对话数据、连接变了，状态跟着变', async () => {
    const { model, conversations, hosts } = await startChat();
    conversations.push({ agent: agentOf({ status: 'running' }) });
    expect(model.getState().conversation?.agent?.status).toBe('running');
    hosts.set({ state: 'offline', nextRetryAt: 1 });
    expect(model.getState().connection?.state).toBe('offline');
    expect(model.getState().sources.providers?.map((provider) => provider.id)).toEqual([
      'claude',
      'codex',
    ]);
  });

  test('草稿还没选 CLI 时按这台 host 上最近的对话补上 CLI、模型、强度、模式；位置一概不补', async () => {
    const recent = agentOf({
      provider: 'codex',
      model: 'gpt',
      thinkingOptionId: 'high',
      currentModeId: 'auto',
    });
    const { model, conversations } = await startChat({
      conversation: draftConversation(),
      recentAgents: [recent],
    });
    // 位置不补：树上每个入口都已经说清放不放项目，null 就是「这次明确不放」
    expect(conversations.drafts).toEqual([
      { choice: { provider: 'codex', model: 'gpt', thinkingOptionId: 'high', modeId: 'auto' } },
    ]);
    await model.dispatch('setDraftText', { text: '你好' });
    expect(conversations.drafts.slice(1)).toEqual([{ text: '你好' }]);
  });

  test('草稿里只交出换成哪个 CLI：按这个 CLI 上次用的补上模型、强度、模式；换位置和取消放项目都改草稿', async () => {
    const recent = agentOf({
      provider: 'codex',
      model: 'gpt',
      thinkingOptionId: 'high',
      currentModeId: 'auto',
    });
    const { model, conversations } = await startChat({
      conversation: draftConversation(),
      recentAgents: [recent],
    });
    await model.dispatch('setChoice', { provider: 'claude' });
    expect(conversations.drafts.at(-1)).toEqual({
      choice: { provider: 'claude', model: 'opus', thinkingOptionId: 'high', modeId: 'default' },
    });
    await model.dispatch('setDraftWorkspace', { workspaceId: TEST_WORKSPACE });
    expect(conversations.drafts.at(-1)).toEqual({ workspaceId: TEST_WORKSPACE });
    await model.dispatch('setDraftWorkspace', { workspaceId: null });
    expect(conversations.drafts.at(-1)).toEqual({ workspaceId: null });
  });

  test('对话里换 CLI 是暂存一次切换，能取消', async () => {
    const { model, conversations } = await startChat();
    await model.dispatch('setChoice', { provider: 'codex' });
    expect(conversations.switches.at(-1)).toMatchObject({ provider: 'codex', model: 'gpt' });
    await model.dispatch('cancelSwitch', {});
    expect(conversations.switches.at(-1)).toBeNull();
  });

  test('发送：没在跑直接开一轮；在跑时照用户选的插话或排队', async () => {
    const { model, conversations } = await startChat();
    await model.dispatch('send', { whileRunning: 'queue' });
    expect(conversations.sends).toEqual(['steer']);
    conversations.push({ agent: agentOf({ status: 'running' }) });
    await model.dispatch('send', { whileRunning: 'queue' });
    expect(conversations.sends).toEqual(['steer', 'queue']);
  });

  test('有挂着的请求时直接发消息：先拒掉它们，再插进这一轮，记下这条是插话', async () => {
    const running = agentOf({ status: 'running', pendingPermissions: [REQUEST] });
    const localMessage = {
      id: 'local:m-9',
      kind: 'message.user' as const,
      at: '2026-12-05T12:00:00Z',
      position: null,
      data: { text: '换个做法', messageId: 'm-9' },
      delivery: 'sending' as const,
    };
    const { model, conversations, agents } = await startChat({
      conversation: conversationOf({
        agent: running,
        window: { ...conversationOf().window, items: [localMessage] },
      }),
    });
    await model.dispatch('send', { whileRunning: 'queue' });
    expect(agents.calls.filter((call) => call.method === 'respond')).toEqual([
      {
        method: 'respond',
        input: {
          hostId: TEST_HOST,
          agentId: TEST_AGENT_ID,
          requestId: 'req-1',
          response: { behavior: 'deny' },
        },
      },
    ]);
    expect(conversations.sends).toEqual(['steer']);
    expect(model.getState().steeredMessageIds).toEqual(['m-9']);
  });

  test('发送失败记下原因，下一次发送先清掉', async () => {
    const { model, conversations } = await startChat({ conversation: draftConversation() });
    conversations.failSendWith(new Error('CLI 没登录'));
    await model.dispatch('send', { whileRunning: 'steer' });
    expect(model.getState().sendError).toBe('CLI 没登录');
    conversations.failSendWith(new Error('还是不行'));
    await model.dispatch('send', { whileRunning: 'steer' });
    expect(model.getState().sendError).toBe('还是不行');
  });

  test('批准、拒绝、回答都走 respond：带上按下的按钮、理由、回答的参数', async () => {
    const { model, agents } = await startChat();
    await model.dispatch('approve', { requestId: 'a', actionId: 'allow-session' });
    await model.dispatch('approve', { requestId: 'b' });
    await model.dispatch('deny', { requestId: 'c', reason: '不要' });
    await model.dispatch('answer', { requestId: 'd', input: { answers: { 问题: '是' } } });
    const responses = agents.calls
      .filter((call) => call.method === 'respond')
      .map((call) => call.input);
    expect(responses).toEqual([
      {
        hostId: TEST_HOST,
        agentId: TEST_AGENT_ID,
        requestId: 'a',
        response: { behavior: 'allow', selectedActionId: 'allow-session' },
      },
      {
        hostId: TEST_HOST,
        agentId: TEST_AGENT_ID,
        requestId: 'b',
        response: { behavior: 'allow' },
      },
      {
        hostId: TEST_HOST,
        agentId: TEST_AGENT_ID,
        requestId: 'c',
        response: { behavior: 'deny', message: '不要' },
      },
      {
        hostId: TEST_HOST,
        agentId: TEST_AGENT_ID,
        requestId: 'd',
        response: { behavior: 'allow', updatedInput: { answers: { 问题: '是' } } },
      },
    ]);
  });

  test('停止、归档调后台；往上翻交给共享数据；连不上时立即重连', async () => {
    const { model, conversations, agents, hosts } = await startChat();
    await model.dispatch('stop', {});
    await model.dispatch('archive', {});
    await model.dispatch('loadOlder', {});
    await model.dispatch('retryConnection', {});
    expect(agents.calls.map((call) => call.method)).toEqual(['listProviders', 'cancel', 'archive']);
    expect(conversations.olderLoads()).toBe(1);
    expect(hosts.retried).toEqual(['ws://host-1.test/ws']);
  });

  test('展开折叠记在这张卡上，存下来；同一个键再展开不重复', async () => {
    const { model } = await startChat();
    await model.dispatch('setExpanded', { key: 'seq:2', isExpanded: true });
    await model.dispatch('setExpanded', { key: 'tools:seq:3', isExpanded: true });
    await model.dispatch('setExpanded', { key: 'seq:2', isExpanded: true });
    await model.dispatch('setExpanded', { key: 'tools:seq:3', isExpanded: false });
    expect(model.snapshot()).toEqual({
      expandedKeys: ['seq:2'],
      dismissedSubagentIds: [],
      savedConversation: null,
    });
  });

  test('收走干完的子 agent 记在这张卡上，存下来；同一个再收不重复', async () => {
    const { model } = await startChat();
    await model.dispatch('dismissSubagents', { subagentIds: ['s1', 's2'] });
    await model.dispatch('dismissSubagents', { subagentIds: ['s2'] });
    expect(model.snapshot()).toMatchObject({ dismissedSubagentIds: ['s1', 's2'] });
  });

  test('CLI 还在加载时界面叫一次重新取，取回来的换掉旧的', async () => {
    const loading = providersOf({ codex: { status: 'loading' } });
    const { model, agents } = await startChat({ providers: loading });
    await model.dispatch('refreshProviders', {});
    await Promise.resolve();
    expect(agents.calls.filter((call) => call.method === 'listProviders')).toHaveLength(2);
  });
});

describe('给新对话选别的目录', () => {
  test('只能在草稿所在的那台电脑上选；选好就打开它、把草稿放进去', async () => {
    const { model, conversations, filePicker } = await startChat({
      conversation: draftConversation(),
      picked: { hostId: TEST_HOST, paths: [NOTES.path] },
    });
    await model.dispatch('pickDraftWorkspace', {});
    expect(filePicker.picks).toMatchObject([
      { hostId: TEST_HOST, lockHost: true, mode: 'directory' },
    ]);
    expect(conversations.drafts.at(-1)).toEqual({ workspaceId: NOTES.id });
  });

  test('取消时什么都不变；打不开时把原因交给界面', async () => {
    const canceled = await startChat({ conversation: draftConversation() });
    const before = canceled.conversations.drafts.length;
    await canceled.model.dispatch('pickDraftWorkspace', {});
    expect(canceled.conversations.drafts).toHaveLength(before);
    const missing = await startChat({
      conversation: draftConversation(),
      picked: { hostId: TEST_HOST, paths: ['/data/gone'] },
    });
    await expect(missing.model.dispatch('pickDraftWorkspace', {})).rejects.toThrow(
      '没有这个目录：/data/gone',
    );
  });

  test('主目录从文件服务取，路径里写成 ~ 用，也交给渲染器（需求 0142）', async () => {
    const { model } = await startChat({ conversation: draftConversation() });
    await expect.poll(() => model.getState().sources.homePath).toBe(TEST_HOME);
    expect(sessionInfoOf(model.getState()).homePath).toBe(TEST_HOME);
  });

  test('个人收藏里没有主目录（Mac 侧栏可以不勾它）：主目录照样取到、交给渲染器（需求 0142）', async () => {
    const { model } = await startChat({ conversation: draftConversation(), favorites: [] });
    await expect.poll(() => sessionInfoOf(model.getState()).homePath).toBe(TEST_HOME);
  });
});

describe('拷贝（需求 0124）', () => {
  test('交来的字原样写进系统剪贴板，回没有失败', async () => {
    const { model, clipboard } = await startChat();
    await expect(model.dispatch('copyText', { text: '这一轮的回复' })).resolves.toEqual({
      failure: null,
    });
    await model.dispatch('copyText', { text: '' });
    expect(clipboard.writes).toEqual(['这一轮的回复', '']);
  });

  const FAILURES: readonly ClipboardErrorCode[] = ['UNAVAILABLE', 'PERMISSION_DENIED', 'INTERNAL'];

  test.each(FAILURES)('写不进去（%s）时把失败码交回界面，再拷能成', async (code) => {
    const { model, clipboard } = await startChat();
    clipboard.failNext(code);
    await expect(model.dispatch('copyText', { text: '第一次' })).resolves.toEqual({
      failure: code,
    });
    await expect(model.dispatch('copyText', { text: '第二次' })).resolves.toEqual({
      failure: null,
    });
    expect(clipboard.writes).toEqual(['第一次', '第二次']);
  });

  test('不是平台失败的错误照常抛出', async () => {
    const broken: Clipboard = {
      writeText: () => Promise.reject(new TypeError('不是剪贴板的错')),
    };
    const { model } = await startChat({ clipboard: broken });
    await expect(model.dispatch('copyText', { text: '回复' })).rejects.toThrow('不是剪贴板的错');
  });
});

describe('正在分叉（需求 0124）', () => {
  const BOUNDARY = { epoch: 'e1', seq: 2 };

  test('分叉只发起、不等分完：那一处记在状态里，分完了去掉；命令马上回来，不堵后面的命令', async () => {
    const { model, conversations } = await startChat();
    const release = conversations.forks.hold();
    await model.dispatch('fork', { boundary: BOUNDARY, isNewCard: false });
    expect(model.getState().forkingBoundaries).toEqual([BOUNDARY]);
    await model.dispatch('setExpanded', { key: 'seq:1', isExpanded: true });
    expect(model.getState().expandedKeys).toEqual(['seq:1']);
    release();
    await expect.poll(() => model.getState().forkingBoundaries).toEqual([]);
    expect(conversations.forks.releases()).toBe(1);
  });

  test('同一处正在分叉时再分不再发起：只分一次', async () => {
    const { model, conversations } = await startChat();
    const release = conversations.forks.hold();
    await model.dispatch('fork', { boundary: BOUNDARY, isNewCard: false });
    await model.dispatch('fork', { boundary: { ...BOUNDARY }, isNewCard: true });
    await model.dispatch('fork', { boundary: null, isNewCard: false });
    expect(conversations.forks.boundaries).toEqual([BOUNDARY, null]);
    release();
    await expect.poll(() => model.getState().forkingBoundaries).toEqual([]);
  });

  test('没分成：那一处去掉，原因记在状态里交给界面，每没成一次次数加一', async () => {
    const { model, conversations } = await startChat();
    conversations.forks.failWith(new Error('取不到这段历史'));
    await model.dispatch('fork', { boundary: null, isNewCard: false });
    await expect
      .poll(() => model.getState().forkFailure)
      .toEqual({ reason: '取不到这段历史', count: 1 });
    expect(model.getState().forkingBoundaries).toEqual([]);
    await model.dispatch('fork', { boundary: null, isNewCard: false });
    await expect
      .poll(() => model.getState().forkFailure)
      .toEqual({ reason: '取不到这段历史', count: 2 });
  });

  test('不存进页签', async () => {
    const { model, conversations } = await startChat();
    conversations.forks.hold();
    await model.dispatch('fork', { boundary: BOUNDARY, isNewCard: false });
    expect(model.getState().forkingBoundaries).toEqual([BOUNDARY]);
    expect(model.snapshot()).toEqual({
      expandedKeys: [],
      dismissedSubagentIds: [],
      savedConversation: null,
    });
  });
});

describe('从新页签宫格里加的（需求 0127）', () => {
  test('在本机 host 上开一份新草稿，不放项目、不带 CLI（CLI 按上次用的补）；这张卡就是这份草稿，焦点要进输入框', async () => {
    const { model, conversations } = await startFromGrid();
    expect(conversations.createdDrafts).toEqual([{ hostId: TEST_HOST, workspaceId: null }]);
    expect(model.getState().key).toEqual({ hostId: TEST_HOST, agentId: TEST_AGENT_ID });
    expect(chatModel.identity?.(model.getState())).toEqual(model.getState().key);
    expect(model.getState().isInputWanted).toBe(true);
    expect(conversations.drafts.map((patch) => Object.keys(patch))).toEqual([['choice']]);
  });

  test('存下来的先只记草稿开在哪台 host、选了哪个目录；发出第一条、后台有了以后记上是哪个对话', async () => {
    const { model, conversations } = await startFromGrid();
    const unsent = { hostId: TEST_HOST, agentId: null, workspaceId: null };
    expect(model.snapshot()).toMatchObject({ savedConversation: unsent });
    conversations.push({ draft: { ...EMPTY_DRAFT, workspaceId: NOTES.id } });
    expect(model.snapshot()).toMatchObject({
      savedConversation: { ...unsent, workspaceId: NOTES.id },
    });
    conversations.push({ phase: 'creating' });
    expect(model.snapshot()).toMatchObject({
      savedConversation: { ...unsent, workspaceId: NOTES.id },
    });
    conversations.push({ phase: 'live', agent: agentOf() });
    expect(model.snapshot()).toMatchObject({
      savedConversation: { hostId: TEST_HOST, agentId: TEST_AGENT_ID, workspaceId: null },
    });
  });

  test('宫格里加两次是两份各自的草稿，不共用一份', async () => {
    const first = await startFromGrid();
    const second = await startChat({ conversations: first.conversations, params: {} });
    expect(first.conversations.createdDrafts).toEqual([
      { hostId: TEST_HOST, workspaceId: null },
      { hostId: TEST_HOST, workspaceId: null },
    ]);
    expect(second.model.getState().key?.hostId).toBe(TEST_HOST);
    expect(second.model.getState().key?.agentId).not.toBe(first.model.getState().key?.agentId);
  });

  test('关掉时放掉草稿的引用：没发的草稿跟着没了', async () => {
    const { model, conversations } = await startFromGrid();
    await model.dispose();
    expect(conversations.leases.every((lease) => lease.isReleased)).toBe(true);
  });

  test('从 agent对话树、分叉打开后台有的对话照旧：不开草稿，存下来的不记对话', async () => {
    const { model, conversations } = await startChat();
    expect(conversations.createdDrafts).toEqual([]);
    expect(model.getState().isInputWanted).toBe(false);
    expect(model.snapshot()).toMatchObject({ savedConversation: null });
  });
});

describe('从 agent对话树、分叉打开的草稿（需求 0136）', () => {
  test('存档里记的对话读不出来（写坏了、旧版本）：只当没记，别的照读', () => {
    const restored = chatModel.persisted?.parse({
      expandedKeys: ['seq:2'],
      savedConversation: { hostId: 3, agentId: 'not-an-id' },
    });
    expect(restored).toEqual({
      expandedKeys: ['seq:2'],
      dismissedSubagentIds: [],
      savedConversation: null,
    });
    expect(chatModel.persisted?.parse({ expandedKeys: [] })).toMatchObject({
      savedConversation: null,
    });
  });

  test('不另开草稿，就是打开的那份；存下来的记着它是没发的草稿、开在哪、选了哪个目录，发出去以后记上是哪个对话', async () => {
    const { model, conversations } = await startChat({
      conversation: conversationOf({
        phase: 'draft',
        draft: { ...EMPTY_DRAFT, workspaceId: NOTES.id },
      }),
    });
    expect(conversations.createdDrafts).toEqual([]);
    expect(model.getState().key).toEqual(PARAMS);
    expect(model.snapshot()).toMatchObject({
      savedConversation: { hostId: TEST_HOST, agentId: null, workspaceId: NOTES.id },
    });
    conversations.push({ phase: 'live', agent: agentOf() });
    expect(model.snapshot()).toMatchObject({
      savedConversation: { ...PARAMS, workspaceId: null },
    });
  });
});

describe('reveal 的入参（需求 0124）', () => {
  const revealInput = chatModel.commands.reveal.input;

  test('提示收任何 JSON 值，目标就是这张卡的 params；agent对话框一项提示都不认', async () => {
    const hintsList = [null, { line: 3 }, '随便什么', 42];
    const accepted = hintsList.map(
      (hints) => revealInput.safeParse({ target: PARAMS, hints }).success,
    );
    expect(accepted).toEqual(hintsList.map(() => true));
    const { model } = await startChat({ conversation: draftConversation() });
    await model.dispatch('reveal', { target: PARAMS, hints: { line: 3 } });
    expect(model.getState().isInputWanted).toBe(true);
  });

  test('目标多了字段、少了字段、写错了都拒；外层多了字段也拒', () => {
    const rejected = [
      { target: { ...PARAMS, extra: true }, hints: null },
      { target: { hostId: TEST_HOST }, hints: null },
      { target: { ...PARAMS, agentId: 1 }, hints: null },
      { target: null, hints: null },
      { target: PARAMS, hints: null, extra: true },
    ];
    expect(rejected.map((input) => revealInput.safeParse(input).success)).toEqual(
      rejected.map(() => false),
    );
  });
});
