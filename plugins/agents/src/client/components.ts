import {
  defineCardType,
  defineComponent,
  type CardTypeDefinition,
  type ComponentDefinition,
} from '@openatelier/sdk';
import { webView } from '@openatelier/ui';
import { chatMessages } from '../../i18n/chat-messages.ts';
import { treeMessages } from '../../i18n/tree-messages.ts';
import { chatModel, type ChatState } from './models/chat.ts';
import { CHAT_TYPE } from './models/chat-type.ts';
import { PICK_MODEL_SHORTCUT_KEYS, QUEUE_SHORTCUT_KEYS } from './models/chat-keys.ts';
import { treeModel, type TreeState } from './models/tree.ts';
import { archivedHeaderOf } from './models/tree-archived.ts';
import { TREE_SHORTCUT_KEYS } from './models/tree-keys.ts';
import { ChatView } from './views/chat-view.tsx';
import { ConversationTreeView } from './views/tree-view.tsx';

// 对话树、对话卡各自把组件和卡片类型加进这两份清单，入口按清单登记

const TREE_ICON = 'messages-square';
const TREE_SIZE = { w: 6, h: 14 };

function hasProjects(state: TreeState): boolean {
  return state.projects.length > 0;
}

function hasArchived(state: TreeState): boolean {
  return archivedHeaderOf(state, state.data, null).count > 0;
}

/** 对话树：列出这棵树加的项目和项目里的对话、不带目录的对话。打开的对话出厂默认进同一张固定住的对话卡。 */
const conversationTree = defineComponent({
  model: treeModel,
  views: { web: webView(ConversationTreeView) },
  tab: { title: () => treeMessages.ref('tabTitle'), icon: () => TREE_ICON, isDirty: () => false },
  opens: { [CHAT_TYPE]: { target: 'bound' } },
  // 后四条作用在选中的那一行上：要知道选中的是哪一行、菜单开在哪，交给视图（tree-view 的 useRowShortcuts）
  shortcuts: [
    {
      id: 'search',
      title: treeMessages.ref('shortcutSearch'),
      keys: TREE_SHORTCUT_KEYS.search,
      command: 'openSearch',
      input: {},
    },
    {
      id: 'newConversation',
      title: treeMessages.ref('shortcutNewConversation'),
      keys: TREE_SHORTCUT_KEYS.newConversation,
      command: 'newConversation',
      input: {},
    },
    {
      id: 'openInNewCard',
      title: treeMessages.ref('menuOpenConversationInNewCard'),
      keys: TREE_SHORTCUT_KEYS.openInNewCard,
    },
    {
      id: 'stop',
      title: treeMessages.ref('menuStopConversation'),
      keys: TREE_SHORTCUT_KEYS.stop,
    },
    {
      id: 'archive',
      title: treeMessages.ref('menuArchiveConversation'),
      keys: TREE_SHORTCUT_KEYS.archive,
    },
    {
      id: 'rowMenu',
      title: treeMessages.ref('shortcutRowMenu'),
      keys: TREE_SHORTCUT_KEYS.rowMenu,
    },
  ],
  // 页签菜单中间那段（需求 0075、0085）：这棵树常用的操作，顶部栏不放组件自己的按钮
  menus: [
    {
      id: 'newConversation',
      title: treeMessages.ref('newConversation'),
      command: 'newConversation',
      input: {},
      shortcut: 'newConversation',
      group: 'create',
    },
    {
      id: 'search',
      title: treeMessages.ref('menuSearchInTree'),
      command: 'openSearch',
      input: {},
      shortcut: 'search',
      group: 'create',
    },
    {
      id: 'addProject',
      title: treeMessages.ref('menuAddProject'),
      command: 'addProject',
      input: {},
      group: 'create',
    },
    {
      id: 'expandAllProjects',
      title: treeMessages.ref('menuExpandAllProjects'),
      command: 'setProjectsCollapsed',
      input: { isCollapsed: false },
      group: 'view',
      when: hasProjects,
    },
    {
      id: 'collapseAllProjects',
      title: treeMessages.ref('menuCollapseAllProjects'),
      command: 'setProjectsCollapsed',
      input: { isCollapsed: true },
      group: 'view',
      when: hasProjects,
    },
    {
      id: 'viewArchived',
      title: treeMessages.ref('menuViewAllArchived'),
      command: 'openArchived',
      input: { scope: null },
      group: 'view',
      when: hasArchived,
    },
  ],
});

// 内容最宽 720，加上两边的提问大纲和滚动条；占满画布的高
const CHAT_SIZE = { w: 14, h: 16 };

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
  name: chatMessages.ref('cardType'),
  defaultSize: CHAT_SIZE,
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
  // 分叉出来的新对话出厂默认进同一张固定住的卡（一次一个新页签）；⌥ 点是在旁边新开一张
  opens: { [CHAT_TYPE]: { target: 'bound' } },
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
    { id: 'rename', title: chatMessages.ref('rename'), command: 'startRename', input: {} },
    { id: 'reload', title: chatMessages.ref('reload'), command: 'reload', input: {} },
    { id: 'archive', title: chatMessages.ref('archive'), command: 'archive', input: {} },
  ],
});

/** 这个插件登记的组件。 */
export const components: readonly ComponentDefinition[] = [conversationTree, chat];

/**
 * 这个插件登记的卡片类型。只有对话树进空白页签的宫格；对话卡不进：它要先有一个对话（`{ hostId, agentId }`），
 * 新对话从对话树开。
 */
export const cardTypes: readonly CardTypeDefinition[] = [
  defineCardType({
    id: 'openatelier.agents/tree',
    title: treeMessages.ref('cardType'),
    icon: TREE_ICON,
    color: 'green',
    defaultSize: TREE_SIZE,
    component: conversationTree.id,
  }),
];
