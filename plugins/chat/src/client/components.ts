import {
  AGENT_SCENE,
  defineCardType,
  defineComponent,
  type CardTypeDefinition,
  type ComponentDefinition,
} from '@openatelier/sdk';
import { webView } from '@openatelier/ui';
import { chatMessages } from '../../i18n/chat-messages.ts';
import { chatModel, type ChatState } from './models/chat.ts';
import { PICK_MODEL_SHORTCUT_KEYS, QUEUE_SHORTCUT_KEYS } from './models/chat-keys.ts';
import { ChatView } from './views/chat-view.tsx';

// 内容最宽 720，加上两边的提问大纲和滚动条；占满画布的高
const CHAT_SIZE = { w: 14, h: 16 };

// 平时的图标也是宫格里那一格的、插件清单里的：机器人。主人 2026-12-08 选的：agent对话树层级列表、agent对话框机器人、
// 目录树文件夹（需求 0127）
const CHAT_ICONS = {
  idle: 'bot',
  running: 'sparkles',
  pending: 'shield-alert',
  error: 'circle-alert',
} as const;

// 页签图标跟着对话的状态变：在跑、要你处理、出错各一个，别的时候是 agent对话框的图标
function chatIconOf(state: ChatState): string {
  const agent = state.conversation?.agent;
  if (agent === null || agent === undefined) {
    return CHAT_ICONS.idle;
  }
  if (agent.pendingPermissions.length > 0) {
    return CHAT_ICONS.pending;
  }
  if (agent.status === 'running') {
    return CHAT_ICONS.running;
  }
  return agent.status === 'error' ? CHAT_ICONS.error : CHAT_ICONS.idle;
}

/**
 * agent对话框：新对话和已有对话是同一张卡；接打开一个对话的场景，按 `{ hostId, agentId }` 认是哪个对话。
 * 新开的卡多大由卡片类型说（外壳读卡片类型的），组件这里不写。
 */
const chat = defineComponent({
  name: chatMessages.ref('cardType'),
  model: chatModel,
  views: { web: webView(ChatView) },
  tab: {
    title: (state) => state.conversation?.agent?.title ?? chatMessages.ref('newConversation'),
    icon: chatIconOf,
    // 只有还没建出来、写了字的新对话关掉会丢东西
    isDirty: (state) =>
      state.conversation?.phase === 'draft' && state.conversation.draft.text !== '',
  },
  accepts: [AGENT_SCENE],
  // 分叉出来的新对话出厂默认进同一张固定住的卡（一次一个新页签）；⌥ 点是在旁边新开一张
  opens: { [AGENT_SCENE]: { target: 'bound', title: chatMessages.ref('forkScene') } },
  // 「排队」要输入框里现在的字，「选模型」开的是控件自己的弹层，都交给视图（chat-composer、model-picker）
  shortcuts: [
    { id: 'queue', title: chatMessages.ref('shortcutQueue'), keys: QUEUE_SHORTCUT_KEYS },
    {
      id: 'pickModel',
      title: chatMessages.ref('shortcutPickModel'),
      keys: PICK_MODEL_SHORTCUT_KEYS,
    },
  ],
  menus: [
    {
      id: 'rename',
      title: chatMessages.ref('renameConversation'),
      command: 'startRename',
      input: {},
    },
    { id: 'reload', title: chatMessages.ref('reload'), command: 'reload', input: {} },
    { id: 'archive', title: chatMessages.ref('archive'), command: 'archive', input: {} },
  ],
});

/** 这个插件登记的组件。 */
export const components: readonly ComponentDefinition[] = [chat];

/** 这个插件登记的卡片类型：agent对话框进新页签的宫格，加出来是一个空的新对话（需求 0127）。 */
export const cardTypes: readonly CardTypeDefinition[] = [
  defineCardType({
    id: 'openatelier.chat/chat',
    title: chatMessages.ref('cardType'),
    icon: CHAT_ICONS.idle,
    color: 'purple',
    defaultSize: CHAT_SIZE,
    component: chat.id,
  }),
];
