import {
  AGENT_SCENE,
  GRID_ROWS,
  defineCardType,
  defineComponent,
  type CardTypeDefinition,
  type ComponentDefinition,
} from '@openatelier/sdk';
import { webView } from '@openatelier/ui';
import { treeMessages } from '../../i18n/tree-messages.ts';
import { treeModel, type TreeState } from './models/tree.ts';
import { archivedHeaderOf } from './models/tree-archived.ts';
import { TREE_SHORTCUT_KEYS } from './models/tree-keys.ts';
import { ConversationTreeView } from './views/tree-view.tsx';

const TREE_ICON = 'list-tree';
// 占满画布高，一屏能多露几行对话；宽 8 列跟新增时的空白卡一样，从宫格选进来不变窄（需求 0132）
const TREE_SIZE = { w: 8, h: GRID_ROWS };

function hasProjects(state: TreeState): boolean {
  return state.projects.length > 0;
}

function hasArchived(state: TreeState): boolean {
  return archivedHeaderOf(state, state.data, null).count > 0;
}

/** agent对话树：列出这棵树加的项目和项目里的对话、不带目录的对话。打开的对话出厂默认进同一张固定住的 agent对话框。 */
const conversationTree = defineComponent({
  model: treeModel,
  views: { web: webView(ConversationTreeView) },
  tab: { title: () => treeMessages.ref('tabTitle'), icon: () => TREE_ICON, isDirty: () => false },
  opens: {
    [AGENT_SCENE]: { target: 'bound', title: treeMessages.ref('openConversationScene') },
  },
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

/** 这个插件登记的组件。 */
export const components: readonly ComponentDefinition[] = [conversationTree];

/** 这个插件登记的卡片类型：agent对话树进空白页签的宫格。 */
export const cardTypes: readonly CardTypeDefinition[] = [
  defineCardType({
    id: 'openatelier.agent-tree/tree',
    title: treeMessages.ref('cardType'),
    icon: TREE_ICON,
    color: 'green',
    defaultSize: TREE_SIZE,
    component: conversationTree.id,
  }),
];
