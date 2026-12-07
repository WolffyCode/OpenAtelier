import {
  defineCardType,
  defineComponent,
  type CardTypeDefinition,
  type ComponentDefinition,
} from '@openatelier/sdk';
import { webView } from '@openatelier/ui';
import { messages } from '../../i18n/messages.ts';
import { FILE_SCENE } from './models/file-scene.ts';
import { textFileModel } from './models/text-file.ts';
import { fileTreeModel } from './models/tree.ts';
import { TREE_SHORTCUT_KEYS } from './models/tree-keys.ts';
import { TextFileView } from './views/text-view.tsx';
import { FileTreeView } from './views/tree-view.tsx';

const TREE_ICON = 'folder-open';
const TEXT_FILE_ICON = 'file-text';
const TREE_SIZE = { w: 6, h: 14 };
const TEXT_FILE_SIZE = { w: 12, h: 14 };

/** 目录树：一张卡显示一个文件夹。打开的文件出厂默认进同一张固定住的看文件的卡。 */
const fileTree = defineComponent({
  model: fileTreeModel,
  views: { web: webView(FileTreeView) },
  tab: {
    title: (state) => state.folder?.name ?? messages.ref('cardType'),
    icon: () => TREE_ICON,
    isDirty: () => false,
  },
  opens: { [FILE_SCENE]: { target: 'bound' } },
  shortcuts: [
    {
      id: 'openFolder',
      title: messages.ref('shortcutOpenFolder'),
      keys: TREE_SHORTCUT_KEYS.openFolder,
      command: 'openFolder',
      input: {},
    },
    {
      id: 'open',
      title: messages.ref('shortcutOpen'),
      keys: TREE_SHORTCUT_KEYS.open,
      command: 'openFocused',
      input: { placement: 'rule' },
    },
    {
      id: 'openInNewCard',
      title: messages.ref('shortcutOpenInNewCard'),
      keys: TREE_SHORTCUT_KEYS.openInNewCard,
      command: 'openFocused',
      input: { placement: 'new-card' },
    },
  ],
  menus: [
    { id: 'openFolder', title: messages.ref('openFolder'), command: 'openFolder', input: {} },
    { id: 'collapseAll', title: messages.ref('collapseAll'), command: 'collapseAll', input: {} },
    { id: 'refresh', title: messages.ref('refresh'), command: 'refresh', input: {} },
  ],
});

/** 看文件：先只把文本照原样显示。目录树按 `{ hostId, path, name }` 打开它。 */
const textFile = defineComponent({
  defaultSize: TEXT_FILE_SIZE,
  model: textFileModel,
  views: { web: webView(TextFileView) },
  tab: { title: (state) => state.file.name, icon: () => TEXT_FILE_ICON, isDirty: () => false },
  accepts: [FILE_SCENE],
});

/** 这个插件登记的组件。 */
export const components: readonly ComponentDefinition[] = [fileTree, textFile];

/** 这个插件登记的卡片类型：目录树进「新增卡片」的宫格；看文件的卡从目录树开。 */
export const cardTypes: readonly CardTypeDefinition[] = [
  defineCardType({
    id: 'openatelier.files/tree',
    title: messages.ref('cardType'),
    icon: TREE_ICON,
    color: 'blue',
    defaultSize: TREE_SIZE,
    component: fileTree.id,
  }),
];
