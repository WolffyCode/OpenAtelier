import { AGENT_SCENE } from '@openatelier/sdk';
import { createTestChatRenderers, createTestModel } from '@openatelier/testkit';
import { describe, expect, test } from 'vitest';
import { chatMessages } from '../../i18n/chat-messages.ts';
import { components } from './components.ts';
import { chatModel } from './models/chat.ts';
import { agentOf, conversationOf, TEST_AGENT_ID, TEST_HOST } from './models/chat-test-data.ts';
import {
  createFakeAgents,
  createFakeConversations,
  createFakeFs,
  createFakeHosts,
  createFakeWorkspaces,
  onlineConnection,
} from './models/chat-test-services.ts';

// 插件里还登记着对话树，按模型认出对话卡，不按在清单里的位置
const chat = components.find((component) => component.model.type === chatModel.type);
const PARAMS = { hostId: TEST_HOST, agentId: TEST_AGENT_ID };
const REQUEST = { id: 'req-1', provider: 'claude', name: 'Bash', kind: 'tool' } as const;

async function startDraft() {
  const conversations = createFakeConversations(conversationOf({ phase: 'draft' }));
  const model = await createTestModel(chatModel, PARAMS, {
    conversations: conversations.service,
    hosts: createFakeHosts(onlineConnection()).hosts,
    agents: createFakeAgents({}).proxy,
    workspaces: createFakeWorkspaces(),
    fs: createFakeFs(),
    chatRenderers: createTestChatRenderers().registry,
  });
  return { model, conversations };
}

describe('对话树打开对话', () => {
  test('声明会打开核心定义的「对话」场景，出厂默认进同一张固定住的卡', () => {
    const tree = components.find((component) => component.model.type !== chatModel.type);
    expect(tree?.opens).toEqual({ [AGENT_SCENE]: { target: 'bound' } });
  });
});

describe('对话卡的页签', () => {
  test('能接打开对话的场景，身份就是 { hostId, agentId }：同一个对话再打开时外壳认得出已经开着', async () => {
    expect(chat?.accepts).toEqual([AGENT_SCENE]);
    // 分叉出来的新对话也按这个场景开
    expect(Object.keys(chat?.opens ?? {})).toEqual([AGENT_SCENE]);
    const { model } = await startDraft();
    expect(chatModel.identity?.(model.getState())).toEqual(PARAMS);
  });

  test('标题：草稿是「新对话」，建出来以后是对话的标题；写了字的草稿关前要确认，建出来以后不用', async () => {
    const { model, conversations } = await startDraft();
    expect(chat?.tab.title(model.getState())).toEqual(chatMessages.ref('newConversation'));
    expect(chat?.tab.isDirty(model.getState())).toBe(false);
    await model.dispatch('setDraftText', { text: '还没发' });
    expect(chat?.tab.isDirty(model.getState())).toBe(true);
    conversations.push({ phase: 'live', agent: agentOf() });
    expect(chat?.tab.title(model.getState())).toBe('修复登录页闪烁');
    expect(chat?.tab.isDirty(model.getState())).toBe(false);
  });

  test('图标跟着对话的状态：平时、在跑、要你处理、出错各不一样', async () => {
    const { model, conversations } = await startDraft();
    const iconOf = () => chat?.tab.icon(model.getState());
    const icons = new Set<string | undefined>([iconOf()]);
    conversations.push({ phase: 'live', agent: agentOf({ status: 'running' }) });
    icons.add(iconOf());
    conversations.push({ agent: agentOf({ status: 'running', pendingPermissions: [REQUEST] }) });
    icons.add(iconOf());
    conversations.push({ agent: agentOf({ status: 'error' }) });
    icons.add(iconOf());
    expect(icons.size).toBe(4);
  });
});
