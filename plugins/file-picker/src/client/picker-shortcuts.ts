import type { ShortcutContribution } from '@openatelier/sdk';
import { messages } from '../../i18n/messages.ts';
import { PICKER_SHORTCUT_KEYS } from './models/key-table.ts';
import type { pickerCommands } from './models/picker.ts';

type PickerShortcut = ShortcutContribution<typeof pickerCommands>;
type PlaceShortcutId = 'goHome' | 'goDesktop' | 'goDocuments' | 'goDownloads';

function goTo(
  id: PlaceShortcutId,
  kind: 'home' | 'desktop' | 'documents' | 'downloads',
): PickerShortcut {
  return {
    id,
    title: messages.ref(id),
    keys: PICKER_SHORTCUT_KEYS[id],
    command: 'goToPlace',
    input: { kind },
  };
}

// 对选中的项做的事（需求 0047）：要看选中了哪些、要提示结果、要弹确认框，都由 PickerView 接
const FILE_SHORTCUTS: readonly PickerShortcut[] = [
  { id: 'copy', title: messages.ref('menuCopy'), keys: PICKER_SHORTCUT_KEYS.copy },
  { id: 'cut', title: messages.ref('menuCut'), keys: PICKER_SHORTCUT_KEYS.cut },
  { id: 'paste', title: messages.ref('menuPaste'), keys: PICKER_SHORTCUT_KEYS.paste },
  { id: 'moveHere', title: messages.ref('menuMoveHere'), keys: PICKER_SHORTCUT_KEYS.moveHere },
  { id: 'duplicate', title: messages.ref('menuDuplicate'), keys: PICKER_SHORTCUT_KEYS.duplicate },
  { id: 'copyPath', title: messages.ref('menuCopyPath'), keys: PICKER_SHORTCUT_KEYS.copyPath },
  { id: 'trash', title: messages.ref('menuTrash'), keys: PICKER_SHORTCUT_KEYS.trash },
  { id: 'remove', title: messages.ref('menuRemove'), keys: PICKER_SHORTCUT_KEYS.remove },
  { id: 'menu', title: messages.ref('menuOpenMenu'), keys: PICKER_SHORTCUT_KEYS.menu },
];

/**
 * 选择器开着时的快捷键（需求 0045、0047），键位照访达。要碰视图的（聚焦搜索框、打开选中的一项、开始起名、看现在显没显示
 * 隐藏文件、对选中的项做的事）不写命令，由 PickerView 接。
 */
export const pickerShortcuts: readonly ShortcutContribution<typeof pickerCommands>[] = [
  {
    id: 'goUp',
    title: messages.ref('up'),
    keys: PICKER_SHORTCUT_KEYS.goUp,
    command: 'goUp',
    input: {},
  },
  { id: 'open', title: messages.ref('shortcutOpen'), keys: PICKER_SHORTCUT_KEYS.open },
  { id: 'focusSearch', title: messages.ref('search'), keys: PICKER_SHORTCUT_KEYS.focusSearch },
  {
    id: 'goToFolder',
    title: messages.ref('shortcutGoToFolder'),
    keys: PICKER_SHORTCUT_KEYS.goToFolder,
  },
  goTo('goHome', 'home'),
  goTo('goDesktop', 'desktop'),
  goTo('goDocuments', 'documents'),
  goTo('goDownloads', 'downloads'),
  {
    id: 'goBack',
    title: messages.ref('back'),
    keys: PICKER_SHORTCUT_KEYS.goBack,
    command: 'goBack',
    input: {},
  },
  {
    id: 'goForward',
    title: messages.ref('forward'),
    keys: PICKER_SHORTCUT_KEYS.goForward,
    command: 'goForward',
    input: {},
  },
  {
    id: 'toggleHidden',
    title: messages.ref('showHidden'),
    keys: PICKER_SHORTCUT_KEYS.toggleHidden,
  },
  { id: 'newFolder', title: messages.ref('newFolder'), keys: PICKER_SHORTCUT_KEYS.newFolder },
  {
    id: 'viewIcons',
    title: messages.ref('viewIcons'),
    keys: PICKER_SHORTCUT_KEYS.viewIcons,
    command: 'setView',
    input: { view: 'icons' },
  },
  {
    id: 'viewList',
    title: messages.ref('viewList'),
    keys: PICKER_SHORTCUT_KEYS.viewList,
    command: 'setView',
    input: { view: 'list' },
  },
  {
    id: 'viewColumns',
    title: messages.ref('viewColumns'),
    keys: PICKER_SHORTCUT_KEYS.viewColumns,
    command: 'setView',
    input: { view: 'columns' },
  },
  ...FILE_SHORTCUTS,
];
