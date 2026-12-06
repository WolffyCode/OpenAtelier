import {
  defineComponent,
  type CardTypeDefinition,
  type ComponentDefinition,
} from '@openatelier/sdk';
import { webView } from '@openatelier/ui';
import { chatMessages } from '../../i18n/chat-messages.ts';
import { CHAT_TYPE, chatModel, type ChatState } from './models/chat.ts';
import { ChatView } from './views/chat-view.tsx';

// 对话树、对话卡各自把组件和卡片类型加进这两份清单，入口按清单登记

const CHAT_ICONS = {
  idle: 'messages-square',
  running: 'sparkles',
  pending: 'shield-alert',
  error: 'circle-alert',
} as const;

// 页签图标跟着对话的状态变：在跑、要你处理、出错各一个，别的时候是对话的图标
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

/** 对话卡：新对话和已有对话是同一张卡；对话树按 `{ hostId, agentId }` 打开它。 */
const chat = defineComponent({
  model: chatModel,
  views: { web: webView(ChatView) },
  tab: {
    title: (state) => state.conversation?.agent?.title ?? chatMessages.ref('newConversation'),
    icon: chatIconOf,
    // 只有还没建出来、写了字的新对话关掉会丢东西
    isDirty: (state) =>
      state.conversation?.phase === 'draft' && state.conversation.draft.text !== '',
  },
  accepts: [CHAT_TYPE],
  menus: [
    { id: 'rename', title: chatMessages.ref('rename'), command: 'startRename', input: {} },
    { id: 'reload', title: chatMessages.ref('reload'), command: 'reload', input: {} },
    { id: 'archive', title: chatMessages.ref('archive'), command: 'archive', input: {} },
  ],
});

/** 这个插件登记的组件。 */
export const components: readonly ComponentDefinition[] = [chat];

/**
 * 这个插件登记的卡片类型。对话卡不进空白页签的宫格：它要先有一个对话（`{ hostId, agentId }`），
 * 新对话从对话树开。
 */
export const cardTypes: readonly CardTypeDefinition[] = [];
