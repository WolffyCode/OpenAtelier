// 选择器的键，照访达。分两种：声明成快捷键的（PICKER_SHORTCUT_KEYS，能查能改，由外壳的按键分发先找，需求 0045），
// 和视图自己认的（方向键、↩、Esc、直接打字：列表本身的操作方式）
import {
  hasCommandModifier,
  matchesShortcut,
  type KeyPress,
  type PickMode,
} from '@openatelier/sdk';

/** 三种看法：图标、列表、分栏，跟访达的 ⌘1 ⌘2 ⌘3 一样。 */
export type PickerView = 'icons' | 'list' | 'columns';

/** 同一个键做什么，要看现在是哪种看法、哪种用法。 */
export interface PickerKeyContext {
  readonly view: PickerView;
  readonly mode: PickMode;
}

/**
 * 焦点在目录内容上时，一个键要模型做什么。
 * - `move`：走一项（`item`）或图标里一行（`row`）；`isExtending` 是按着 ⇧，只在选多个文件时扩选。
 * - `expand`、`collapse`：列表里展开、收起选中的目录，收起的不是目录时回到上一层那一行。
 * - `enterColumn`、`leaveColumn`：分栏里进下一列、回上一列。
 * - `open`：目录进去，能选的文件选它；`confirm`：按主按钮。
 * - `escape`：先清搜索，再取消多选，最后取消关掉。
 * 上一级、搜索、看法这些是声明的快捷键（{@link PICKER_SHORTCUT_KEYS}），不在这里。
 */
export type PickerCommand =
  | {
      readonly kind: 'move';
      readonly step: 'item' | 'row';
      readonly delta: 1 | -1;
      readonly isExtending: boolean;
    }
  | { readonly kind: 'expand' | 'collapse' | 'enterColumn' | 'leaveColumn' }
  | { readonly kind: 'open' | 'confirm' | 'escape' }
  | { readonly kind: 'typeAhead'; readonly key: string };

/** 选择器声明的快捷键的默认键（需求 0045），选择器开着时算；键位照访达。 */
export const PICKER_SHORTCUT_KEYS = {
  goUp: ['Mod+ArrowUp'],
  open: ['Mod+ArrowDown'],
  focusSearch: ['Mod+F'],
  goToFolder: ['Mod+Shift+G'],
  goHome: ['Mod+Shift+H'],
  toggleHidden: ['Mod+Shift+.'],
  newFolder: ['Mod+Shift+N'],
  viewIcons: ['Mod+1'],
  viewList: ['Mod+2'],
  viewColumns: ['Mod+3'],
  goBack: ['Mod+['],
  goForward: ['Mod+]'],
  goDesktop: ['Mod+Shift+D'],
  goDocuments: ['Mod+Shift+O'],
  goDownloads: ['Mod+Alt+L'],
  copy: ['Mod+C'],
  cut: ['Mod+X'],
  paste: ['Mod+V'],
  moveHere: ['Mod+Alt+V'],
  duplicate: ['Mod+D'],
  copyPath: ['Mod+Alt+C'],
  trash: ['Mod+Backspace'],
  remove: ['Mod+Alt+Backspace'],
  menu: ['Shift+F10', 'ContextMenu'],
} as const;

/** 焦点在搜索框里时，一个键要模型做什么；`leaveSearch` 是有字先清空、没字回到列表。 */
export type SearchCommand =
  | { readonly kind: 'leaveSearch' | 'completePath' | 'openResult' }
  | { readonly kind: 'moveResult'; readonly delta: 1 | -1 };

/** 焦点在名字框里（新建、重命名）时，一个键要做什么。 */
export type RenameCommand = { readonly kind: 'commitName' | 'cancelName' };

interface KeyBinding<Command> {
  readonly keys: string;
  readonly command: Command;
}

function move(
  keys: string,
  step: 'item' | 'row',
  delta: 1 | -1,
): readonly KeyBinding<PickerCommand>[] {
  return [
    { keys: `Shift+${keys}`, command: { kind: 'move', step, delta, isExtending: true } },
    { keys, command: { kind: 'move', step, delta, isExtending: false } },
  ];
}

const ESCAPE_BINDING: KeyBinding<PickerCommand> = { keys: 'Escape', command: { kind: 'escape' } };

const ARROW_BINDINGS: Readonly<Record<PickerView, readonly KeyBinding<PickerCommand>[]>> = {
  icons: [
    ...move('ArrowLeft', 'item', -1),
    ...move('ArrowRight', 'item', 1),
    ...move('ArrowUp', 'row', -1),
    ...move('ArrowDown', 'row', 1),
  ],
  list: [
    ...move('ArrowUp', 'item', -1),
    ...move('ArrowDown', 'item', 1),
    { keys: 'ArrowRight', command: { kind: 'expand' } },
    { keys: 'ArrowLeft', command: { kind: 'collapse' } },
  ],
  columns: [
    ...move('ArrowUp', 'item', -1),
    ...move('ArrowDown', 'item', 1),
    { keys: 'ArrowRight', command: { kind: 'enterColumn' } },
    { keys: 'ArrowLeft', command: { kind: 'leaveColumn' } },
  ],
};

const ENTER_KEY = 'Enter';

const SEARCH_BINDINGS: readonly KeyBinding<SearchCommand>[] = [
  { keys: 'Escape', command: { kind: 'leaveSearch' } },
  { keys: 'ArrowUp', command: { kind: 'moveResult', delta: -1 } },
  { keys: 'ArrowDown', command: { kind: 'moveResult', delta: 1 } },
  { keys: ENTER_KEY, command: { kind: 'openResult' } },
];
const COMPLETE_PATH_BINDING: KeyBinding<SearchCommand> = {
  keys: 'Tab',
  command: { kind: 'completePath' },
};

const RENAME_BINDINGS: readonly KeyBinding<RenameCommand>[] = [
  { keys: ENTER_KEY, command: { kind: 'commitName' } },
  { keys: 'Escape', command: { kind: 'cancelName' } },
];

function findCommand<Command>(
  bindings: readonly KeyBinding<Command>[],
  press: KeyPress,
): Command | undefined {
  return bindings.find((binding) => matchesShortcut(binding.keys, press))?.command;
}

// 按着 ⌘、Ctrl、Alt 时打的不是字；单个字符按字素数，表情符号是两个码元
function typedCharacter(press: KeyPress): string | undefined {
  const isSingleCharacter = Array.from(press.key).length === 1;
  return !hasCommandModifier(press) && isSingleCharacter ? press.key : undefined;
}

/** 焦点在目录内容上时按了这个键要做什么；不认识的键是 `undefined`，交给浏览器。 */
export function pickerKeyCommand(
  press: KeyPress,
  context: PickerKeyContext,
): PickerCommand | undefined {
  const enterCommand: PickerCommand = { kind: context.mode === 'directory' ? 'confirm' : 'open' };
  const bindings = [
    ESCAPE_BINDING,
    ...ARROW_BINDINGS[context.view],
    { keys: ENTER_KEY, command: enterCommand },
  ];
  const bound = findCommand(bindings, press);
  if (bound !== undefined) {
    return bound;
  }
  const character = typedCharacter(press);
  return character === undefined ? undefined : { kind: 'typeAhead', key: character };
}

/** 焦点在搜索框里时按了这个键要做什么。Tab 只在打的是路径时拿来补全，不然照常换焦点。 */
export function searchKeyCommand(
  press: KeyPress,
  context: { readonly isPathInput: boolean },
): SearchCommand | undefined {
  const bindings = context.isPathInput
    ? [...SEARCH_BINDINGS, COMPLETE_PATH_BINDING]
    : SEARCH_BINDINGS;
  return findCommand(bindings, press);
}

/** 焦点在名字框里时按了这个键要做什么：↩ 定下名字，Esc 不要了，别的照常打字。 */
export function renameKeyCommand(press: KeyPress): RenameCommand | undefined {
  return findCommand(RENAME_BINDINGS, press);
}
