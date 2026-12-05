// 选择器开着时它是弹出层，键全归它；外壳占用的键（SHELL_SHORTCUTS）照样被外壳截下，所以这里一个都不用。
// 键位照访达：返回、前进在访达是 ⌘[ ⌘]，外壳占了，只点按钮
import { matchesShortcut, type KeyPress } from '@openatelier/sdk';
import type { PickMode } from './pick-target.ts';

/** 三种看法：图标、列表、分栏，跟访达的 ⌘1 ⌘2 ⌘3 一样。 */
type PickerView = 'icons' | 'list' | 'columns';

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
 */
export type PickerCommand =
  | {
      readonly kind: 'move';
      readonly step: 'item' | 'row';
      readonly delta: 1 | -1;
      readonly isExtending: boolean;
    }
  | { readonly kind: 'expand' | 'collapse' | 'enterColumn' | 'leaveColumn' }
  | { readonly kind: 'open' | 'confirm' | 'goUp' | 'goHome' | 'goToFolder' | 'focusSearch' }
  | { readonly kind: 'toggleHidden' | 'newFolder' | 'escape' }
  | { readonly kind: 'setView'; readonly view: PickerView }
  | { readonly kind: 'typeAhead'; readonly key: string };

/** 焦点在搜索框里时，一个键要模型做什么；`leaveSearch` 是有字先清空、没字回到列表。 */
export type SearchCommand =
  | { readonly kind: 'leaveSearch' | 'completePath' | 'openResult' }
  | { readonly kind: 'moveResult'; readonly delta: 1 | -1 };

/** 焦点在新文件夹的名字框里时，一个键要模型做什么。 */
export type RenameCommand = { readonly kind: 'commitFolder' | 'cancelFolder' };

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

const COMMON_BINDINGS: readonly KeyBinding<PickerCommand>[] = [
  { keys: 'Meta+ArrowUp', command: { kind: 'goUp' } },
  { keys: 'Meta+ArrowDown', command: { kind: 'open' } },
  { keys: 'Meta+F', command: { kind: 'focusSearch' } },
  { keys: 'Meta+Shift+G', command: { kind: 'goToFolder' } },
  { keys: 'Meta+Shift+H', command: { kind: 'goHome' } },
  { keys: 'Meta+Shift+.', command: { kind: 'toggleHidden' } },
  { keys: 'Meta+Shift+N', command: { kind: 'newFolder' } },
  { keys: 'Meta+1', command: { kind: 'setView', view: 'icons' } },
  { keys: 'Meta+2', command: { kind: 'setView', view: 'list' } },
  { keys: 'Meta+3', command: { kind: 'setView', view: 'columns' } },
  { keys: 'Escape', command: { kind: 'escape' } },
];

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
  { keys: ENTER_KEY, command: { kind: 'commitFolder' } },
  { keys: 'Escape', command: { kind: 'cancelFolder' } },
];

/** 选择器在目录内容上用到的每一个键的写法，三种看法合起来。 */
export const PICKER_KEY_BINDINGS: readonly string[] = [
  ...new Set([
    ...COMMON_BINDINGS.map((binding) => binding.keys),
    ...Object.values(ARROW_BINDINGS).flatMap((bindings) => bindings.map((binding) => binding.keys)),
    ENTER_KEY,
  ]),
];

function findCommand<Command>(
  bindings: readonly KeyBinding<Command>[],
  press: KeyPress,
): Command | undefined {
  return bindings.find((binding) => matchesShortcut(binding.keys, press))?.command;
}

const COMMAND_MODIFIERS = ['Meta', 'Control', 'Alt'];

// 按着 ⌘、Ctrl、Alt 时打的不是字；单个字符按字素数，表情符号是两个码元
function typedCharacter(press: KeyPress): string | undefined {
  const isCommand = COMMAND_MODIFIERS.some((modifier) => press.getModifierState(modifier));
  const isSingleCharacter = Array.from(press.key).length === 1;
  return !isCommand && isSingleCharacter ? press.key : undefined;
}

/** 焦点在目录内容上时按了这个键要做什么；不认识的键是 `undefined`，交给浏览器。 */
export function pickerKeyCommand(
  press: KeyPress,
  context: PickerKeyContext,
): PickerCommand | undefined {
  const enterCommand: PickerCommand = { kind: context.mode === 'directory' ? 'confirm' : 'open' };
  const bindings = [
    ...COMMON_BINDINGS,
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

/** 焦点在新文件夹的名字框里时按了这个键要做什么：↩ 建，Esc 不建，别的照常打字。 */
export function renameKeyCommand(press: KeyPress): RenameCommand | undefined {
  return findCommand(RENAME_BINDINGS, press);
}
