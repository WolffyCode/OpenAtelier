import {
  defineCardType,
  defineComponent,
  type CardTypeDefinition,
  type ComponentDefinition,
} from '@openatelier/sdk';
import { webView } from '@openatelier/ui';
import { treeMessages } from '../../i18n/tree-messages.ts';
import { treeModel } from './models/tree.ts';
import { CARD_KEYS } from './models/tree-keys.ts';
import { ConversationTreeView } from './views/tree-view.tsx';

// 对话树、对话卡各自把组件和卡片类型加进这两份清单，入口按清单登记

const TREE_ICON = 'messages-square';
const TREE_SIZE = { w: 6, h: 14 };

/** 对话树：列出这棵树加的项目和项目里的对话、不带目录的对话。打开的对话出厂默认进同一张固定住的对话卡。 */
const conversationTree = defineComponent({
  model: treeModel,
  views: { web: webView(ConversationTreeView) },
  tab: { title: () => treeMessages.ref('tabTitle'), icon: () => TREE_ICON, isDirty: () => false },
  opens: { 'openatelier.agents/chat': { target: 'bound' } },
  shortcuts: [
    { key: CARD_KEYS.search, command: 'openSearch', input: {} },
    { key: CARD_KEYS.newConversation, command: 'newConversation', input: {} },
  ],
});

/** 这个插件登记的组件。 */
export const components: readonly ComponentDefinition[] = [conversationTree];

/** 这个插件登记的卡片类型。 */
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
