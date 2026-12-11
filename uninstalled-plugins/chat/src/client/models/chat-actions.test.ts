import { createTestChatRenderers, createTestModel } from '@openatelier/testkit';
import { describe, expect, onTestFinished, test, vi } from 'vitest';
import { chatModel } from './chat.ts';
import {
  agentOf,
  conversationOf,
  providersOf,
  TEST_AGENT_ID,
  TEST_HOST,
} from './chat-test-data.ts';
import {
  createFakeAgents,
  createFakeConversations,
  createFakeFs,
  createFakeHosts,
  createFakeWorkspaces,
  onlineConnection,
  QUEUED,
} from './chat-test-services.ts';

const REF = { hostId: TEST_HOST, agentId: TEST_AGENT_ID };

const TEN_MINUTES_MS = 600_000;

async function startChat(conversation = conversationOf({ agent: agentOf() })) {
  const conversations = createFakeConversations(conversation);
  const agents = createFakeAgents({ listProviders: { providers: providersOf() } });
  const model = await createTestModel(chatModel, REF, {
    conversations: conversations.service,
    hosts: createFakeHosts(onlineConnection()).hosts,
    agents: agents.proxy,
    workspaces: createFakeWorkspaces(),
    fs: createFakeFs(),
    chatRenderers: createTestChatRenderers().registry,
  });
  const callsTo = (method: string) =>
    agents.calls.filter((call) => call.method === method).map((call) => call.input);
  return { model, conversations, callsTo };
}

describe('agent对话框上直接改这个对话', () => {
  test('改名：开输入框、交去掉空白的标题、收起；空的不交；取消就收起', async () => {
    const { model, callsTo } = await startChat();
    await model.dispatch('startRename', {});
    expect(model.getState().isRenaming).toBe(true);
    await model.dispatch('rename', { title: '  新名字 ' });
    expect(model.getState().isRenaming).toBe(false);
    await model.dispatch('rename', { title: '   ' });
    await model.dispatch('startRename', {});
    await model.dispatch('cancelRename', {});
    expect(model.getState().isRenaming).toBe(false);
    expect(callsTo('rename')).toEqual([{ ...REF, title: '新名字' }]);
  });

  test('同一个 CLI 改模型、强度、模式马上生效：只交改了的那一项，带上对话现在的 CLI', async () => {
    const { model, callsTo } = await startChat();
    await model.dispatch('setChoice', {
      provider: 'claude',
      model: 'haiku',
      thinkingOptionId: 'high',
      modeId: 'default',
    });
    await model.dispatch('setChoice', {
      provider: 'claude',
      model: 'opus',
      thinkingOptionId: 'high',
      modeId: 'bypassPermissions',
    });
    await model.dispatch('setChoice', {
      provider: 'claude',
      model: 'opus',
      thinkingOptionId: 'high',
      modeId: 'default',
    });
    expect(callsTo('applyConfig')).toEqual([
      { ...REF, expectedProvider: 'claude', model: 'haiku' },
      { ...REF, expectedProvider: 'claude', modeId: 'bypassPermissions' },
    ]);
  });

  test('排队的消息：编辑撤回并把文字接在输入框后面；立即发插进这一轮；取消撤回', async () => {
    const draft = { text: '正在写', images: [], attachments: [], workspaceId: null, choice: null };
    const { model, conversations, callsTo } = await startChat(
      conversationOf({ agent: agentOf(), draft }),
    );
    await model.dispatch('editQueued', { messageId: QUEUED.id });
    expect(conversations.drafts.at(-1)).toEqual({ text: '正在写\n排着的那条', attachments: [] });
    await model.dispatch('promoteQueued', { messageId: 'q-2' });
    await model.dispatch('cancelQueued', { messageId: 'q-3' });
    expect(callsTo('withdrawQueued')).toEqual([
      { ...REF, messageId: QUEUED.id },
      { ...REF, messageId: 'q-3' },
    ]);
    expect(callsTo('promoteQueued')).toEqual([
      { ...REF, messageId: 'q-2', activeTurnBehavior: 'steer' },
    ]);
  });

  test('恢复归档、重新加载调后台', async () => {
    const { model, callsTo } = await startChat();
    await model.dispatch('unarchive', {});
    await model.dispatch('reload', {});
    expect(callsTo('unarchive')).toEqual([REF]);
    expect(callsTo('reload')).toEqual([REF]);
  });

  test('看得见时对话要你看就清未读，同一次提醒只清一次；看不见的不清', async () => {
    const { model, conversations, callsTo } = await startChat();
    const remind = (at: string) =>
      conversations.push({ agent: agentOf({ requiresAttention: true, attentionTimestamp: at }) });
    remind('2026-12-05T12:01:00Z');
    expect(callsTo('clearAttention')).toEqual([]);
    model.activate();
    expect(callsTo('clearAttention')).toEqual([REF]);
    remind('2026-12-05T12:01:00Z');
    remind('2026-12-05T12:02:00Z');
    expect(callsTo('clearAttention')).toEqual([REF, REF]);
    model.deactivate();
    remind('2026-12-05T12:03:00Z');
    expect(callsTo('clearAttention')).toHaveLength(2);
  });
});

describe('输入框里查文件、取命令', () => {
  test('查文件：结果写进状态，目录外的不给', async () => {
    const { model } = await startChat();
    await model.dispatch('searchFiles', { query: 'README' });
    await expect.poll(() => model.getState().lookups.files?.status).toBe('ready');
    const paths = model.getState().lookups.files?.items.map((file) => file.path);
    expect(paths).toEqual(['README.md']);
  });

  test('草稿的命令表这张卡不记，每次都问后台（后台那层记着，需求 0137）；换了选择按新的取', async () => {
    const choice = { provider: 'claude', model: 'opus' };
    const draft = { text: '', images: [], attachments: [], workspaceId: null, choice };
    const { model, conversations, callsTo } = await startChat(
      conversationOf({ phase: 'draft', draft }),
    );
    const load = async () => {
      await model.dispatch('loadCommands', { isRetry: false });
      await expect.poll(() => model.getState().lookups.commands?.status).toBe('ready');
    };
    await load();
    await load();
    expect(callsTo('listDraftCommands')).toHaveLength(2);
    conversations.push({ draft: { ...draft, choice: { provider: 'codex', model: 'gpt' } } });
    await load();
    expect(callsTo('listDraftCommands').at(-1)).toMatchObject({ provider: 'codex' });
  });

  test('已有对话的命令表取到以后十分钟内直接用，过了再取；重试不看记着的', async () => {
    const startedAt = Date.now();
    const now = vi.spyOn(Date, 'now').mockReturnValue(startedAt);
    onTestFinished(() => now.mockRestore());
    const { model, callsTo } = await startChat();
    const load = async (isRetry = false) => {
      await model.dispatch('loadCommands', { isRetry });
      await expect.poll(() => model.getState().lookups.commands?.status).toBe('ready');
    };
    await load();
    now.mockReturnValue(startedAt + TEN_MINUTES_MS - 1);
    await load();
    expect(callsTo('listCommands')).toHaveLength(1);
    await load(true);
    expect(callsTo('listCommands')).toHaveLength(2);
    now.mockReturnValue(startedAt + TEN_MINUTES_MS * 2);
    await load();
    expect(callsTo('listCommands')).toHaveLength(3);
  });
});
