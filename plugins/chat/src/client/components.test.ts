import { AGENT_SCENE } from '@openatelier/sdk';
import { createTestChatRenderers, createTestModel } from '@openatelier/testkit';
import { hasIcon } from '@openatelier/ui';
import { describe, expect, test } from 'vitest';
import manifest from '../../plugin.json' with { type: 'json' };
import { chatMessages } from '../../i18n/chat-messages.ts';
import { cardTypes, components } from './components.ts';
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

// 机器人：主人 2026-12-08 选的，跟 agent对话树的层级列表、目录树的文件夹分得开
const CHAT_ICON = 'bot';
const [chat] = components;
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

describe('agent对话框的页签', () => {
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

  test('对话不在了、又没有标题：标题写「对话不在了」，不写「新对话」（需求 0136）', async () => {
    const { model, conversations } = await startDraft();
    conversations.push({ phase: 'missing', agent: null });
    expect(chat?.tab.title(model.getState())).toEqual(chatMessages.ref('missingConversation'));
  });

  test('页签菜单的重命名、重新加载、归档只在对话建出来以后列：草稿、正在建、不在了都不列（需求 0136）', async () => {
    const { model, conversations } = await startDraft();
    const listedIds = () =>
      (chat?.menus ?? [])
        .filter((menu) => menu.when?.(model.getState()) ?? true)
        .map((menu) => menu.id);
    expect(listedIds()).toEqual([]);
    conversations.push({ phase: 'creating' });
    expect(listedIds()).toEqual([]);
    conversations.push({ phase: 'live', agent: agentOf() });
    expect(listedIds()).toEqual(['rename', 'reload', 'archive']);
    conversations.push({ phase: 'missing', agent: null });
    expect(listedIds()).toEqual([]);
  });

  test('分叉出去的那种打开叫「分叉对话」；页签菜单里改名叫「重命名对话…」，跟外壳的「重命名页签…」分开（需求 0152）', () => {
    expect(chat?.opens?.[AGENT_SCENE]).toEqual({
      target: 'bound',
      title: chatMessages.ref('forkScene'),
    });
    expect(chat?.menus?.find((menu) => menu.id === 'rename')?.title).toEqual(
      chatMessages.ref('renameConversation'),
    );
    const zh = chatMessages.pick('zh-CN');
    const en = chatMessages.pick('en');
    expect([zh.forkScene, zh.renameConversation]).toEqual(['分叉对话', '重命名对话…']);
    expect([en.forkScene, en.renameConversation]).toEqual([
      'Fork conversation',
      'Rename conversation…',
    ]);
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

describe('agent对话框进新页签的宫格（需求 0127）', () => {
  test('登记一种卡片类型指向这个组件：名字是 agent对话框，新开的卡 14 × 16；组件自己不再写大小，外壳读卡片类型的', () => {
    expect(cardTypes).toEqual([
      {
        id: 'openatelier.chat/chat',
        title: chatMessages.ref('cardType'),
        icon: 'bot',
        color: 'purple',
        defaultSize: { w: 14, h: 16 },
        component: chat?.id,
      },
    ]);
    expect(chat?.defaultSize).toBeUndefined();
  });

  test('插件清单、宫格里的卡片类型、页签平时都用机器人 bot，图标表里有它；颜色避开 agent对话树的绿、目录树的蓝', async () => {
    const [cardType] = cardTypes;
    const { model } = await startDraft();
    expect(manifest.icon).toBe(CHAT_ICON);
    expect(cardType?.icon).toBe(CHAT_ICON);
    expect(chat?.tab.icon(model.getState())).toBe(CHAT_ICON);
    expect(hasIcon(CHAT_ICON)).toBe(true);
    expect(['green', 'blue']).not.toContain(cardType?.color);
  });
});
