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
import type { FileTreeState } from './models/tree-state.ts';
import { TREE_SHORTCUT_KEYS } from './models/tree-keys.ts';
import { TextFileView } from './views/text-view.tsx';
import { FileTreeView } from './views/tree-view.tsx';

const TREE_ICON = 'folder-open';
const TEXT_FILE_ICON = 'file-text';
const TREE_SIZE = { w: 6, h: 14 };
const TEXT_FILE_SIZE = { w: 12, h: 14 };

function hasFolder(state: FileTreeState): boolean {
  return state.folder !== null;
}

// 名字框只能插在树里，搜着时不新建
function canCreate(state: FileTreeState): boolean {
  return state.folder !== null && state.search === null;
}

function canUndo(state: FileTreeState): boolean {
  return state.undoStack.length > 0 && state.transfer === null;
}

/** 目录树：一张卡显示一个文件夹。打开的文件出厂默认进同一张固定住的看文件的卡。 */
const fileTree = defineComponent({
  model: fileTreeModel,
  views: { web: webView(FileTreeView) },
  tab: {
    title: (state) => state.folder?.name ?? messages.ref('cardType'),
    icon: () => TREE_ICON,
    isDirty: () => false,
  },
  opens: { [FILE_SCENE]: { target: 'bound', title: messages.ref('openFileScene') } },
  shortcuts: [
    {
      id: 'openFolder',
      title: messages.ref('shortcutOpenFolder'),
      keys: TREE_SHORTCUT_KEYS.openFolder,
      command: 'openFolder',
      input: {},
    },
    {
      id: 'search',
      title: messages.ref('searchInTree'),
      keys: TREE_SHORTCUT_KEYS.search,
      command: 'openSearch',
      input: {},
    },
    {
      id: 'newFile',
      title: messages.ref('shortcutNewFile'),
      keys: TREE_SHORTCUT_KEYS.newFile,
      command: 'beginCreate',
      input: { isFolder: false },
    },
    {
      id: 'newFolder',
      title: messages.ref('shortcutNewFolder'),
      keys: TREE_SHORTCUT_KEYS.newFolder,
      command: 'beginCreate',
      input: { isFolder: true },
    },
    {
      id: 'trash',
      title: messages.ref('moveToTrash'),
      keys: TREE_SHORTCUT_KEYS.trash,
      command: 'trashSelected',
      input: {},
    },
    {
      id: 'reveal',
      title: messages.ref('revealInFinder'),
      keys: TREE_SHORTCUT_KEYS.reveal,
      command: 'revealInFileManager',
      input: {},
    },
    {
      id: 'copy',
      title: messages.ref('copy'),
      keys: TREE_SHORTCUT_KEYS.copy,
      command: 'copySelected',
      input: {},
    },
    {
      id: 'cut',
      title: messages.ref('cut'),
      keys: TREE_SHORTCUT_KEYS.cut,
      command: 'cutSelected',
      input: {},
    },
    {
      id: 'undo',
      title: messages.ref('undo'),
      keys: TREE_SHORTCUT_KEYS.undo,
      command: 'undo',
      input: {},
    },
    {
      id: 'copyPath',
      title: messages.ref('copyPath'),
      keys: TREE_SHORTCUT_KEYS.copyPath,
      command: 'copyPaths',
      input: { form: 'absolute' },
    },
    {
      id: 'copyRelativePath',
      title: messages.ref('copyRelativePath'),
      keys: TREE_SHORTCUT_KEYS.copyRelativePath,
      command: 'copyPaths',
      input: { form: 'relative' },
    },
    // 粘贴由视图接：要带界面语言里的「副本」，模型拿不到
    { id: 'paste', title: messages.ref('paste'), keys: TREE_SHORTCUT_KEYS.paste },
    {
      id: 'pasteMove',
      title: messages.ref('shortcutPasteMove'),
      keys: TREE_SHORTCUT_KEYS.pasteMove,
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
  // 没打开文件夹时只列「打开文件夹…」（需求 0075 的规矩）；打开了是新建、搜、看法三组
  menus: [
    {
      id: 'openFolder',
      title: messages.ref('openFolder'),
      command: 'openFolder',
      input: {},
      shortcut: 'openFolder',
    },
    {
      id: 'newFile',
      title: messages.ref('newFile'),
      command: 'beginCreate',
      input: { isFolder: false },
      shortcut: 'newFile',
      group: 'create',
      when: canCreate,
    },
    {
      id: 'newFolder',
      title: messages.ref('newFolder'),
      command: 'beginCreate',
      input: { isFolder: true },
      shortcut: 'newFolder',
      group: 'create',
      when: canCreate,
    },
    {
      id: 'undo',
      title: messages.ref('undo'),
      command: 'undo',
      input: {},
      shortcut: 'undo',
      group: 'create',
      when: hasFolder,
      isEnabled: canUndo,
    },
    {
      id: 'search',
      title: messages.ref('searchInTree'),
      command: 'openSearch',
      input: {},
      shortcut: 'search',
      group: 'find',
      when: hasFolder,
    },
    {
      id: 'collapseAll',
      title: messages.ref('collapseAll'),
      command: 'collapseAll',
      input: {},
      group: 'view',
      when: hasFolder,
    },
    {
      id: 'refresh',
      title: messages.ref('refresh'),
      command: 'refresh',
      input: {},
      group: 'view',
      when: hasFolder,
    },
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
