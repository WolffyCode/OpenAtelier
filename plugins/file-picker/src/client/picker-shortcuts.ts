import type { ShortcutContribution } from '@openatelier/sdk';
import { messages } from '../../i18n/messages.ts';
import { PICKER_SHORTCUT_KEYS } from './models/key-table.ts';
import type { pickerCommands } from './models/picker.ts';

/**
 * 选择器开着时的快捷键（需求 0045），键位照访达。要碰视图的（聚焦搜索框、打开选中的一项、开始起名、看现在显没显示
 * 隐藏文件）不写命令，由 PickerView 接。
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
  {
    id: 'goHome',
    title: messages.ref('goHome'),
    keys: PICKER_SHORTCUT_KEYS.goHome,
    command: 'goHome',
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
];
