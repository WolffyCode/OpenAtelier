import { formatShortcut, type KeyPress } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import {
  PICKER_SHORTCUT_KEYS,
  pickerKeyCommand,
  renameKeyCommand,
  searchKeyCommand,
  type PickerKeyContext,
} from './key-table.ts';

const CODE_OF_PUNCTUATION: Readonly<Record<string, string>> = {
  '.': 'Period',
  '[': 'BracketLeft',
  ']': 'BracketRight',
};

/** 按写法造一次按键，跟浏览器的 KeyboardEvent 一样带 key、code 和修饰键。 */
function press(binding: string): KeyPress {
  const parts = binding.split('+');
  const key = parts.at(-1) ?? '';
  const modifiers = new Set(parts.slice(0, -1).map((name) => (name === 'Ctrl' ? 'Control' : name)));
  let code = CODE_OF_PUNCTUATION[key] ?? key;
  if (/^[a-z]$/i.test(key)) {
    code = `Key${key.toUpperCase()}`;
  } else if (/^\d$/.test(key)) {
    code = `Digit${key}`;
  }
  return { key, code, getModifierState: (modifier) => modifiers.has(modifier) };
}

const LIST_DIRECTORY: PickerKeyContext = { view: 'list', mode: 'directory' };
const LIST_FILES: PickerKeyContext = { view: 'list', mode: 'files' };
const ICONS: PickerKeyContext = { view: 'icons', mode: 'files' };
const COLUMNS: PickerKeyContext = { view: 'columns', mode: 'file' };

describe('选择器的键：三种看法都一样的', () => {
  test('Esc 交给视图：先清搜索，再取消多选，最后关掉', () => {
    for (const context of [LIST_DIRECTORY, ICONS, COLUMNS]) {
      expect(pickerKeyCommand(press('Escape'), context)).toEqual({ kind: 'escape' });
    }
  });

  test('↩：选目录时是主按钮，选文件时是打开（目录进去、文件选它）', () => {
    expect(pickerKeyCommand(press('Enter'), LIST_DIRECTORY)).toEqual({ kind: 'confirm' });
    expect(pickerKeyCommand(press('Enter'), LIST_FILES)).toEqual({ kind: 'open' });
    expect(pickerKeyCommand(press('Enter'), COLUMNS)).toEqual({ kind: 'open' });
  });
});

describe('选择器声明的快捷键（需求 0045）', () => {
  test('键位照访达：去哪、怎么看、新建，和对选中的项做的事（拷贝、粘贴、副本、废纸篓、菜单）', () => {
    // 按 Mac 菜单里显示的样子核对，一条快捷键有几个键的用空格隔开
    const shown = Object.fromEntries(
      Object.entries(PICKER_SHORTCUT_KEYS).map(([id, keys]) => [
        id,
        keys.map((key) => formatShortcut(key, 'mac')).join(' '),
      ]),
    );
    expect(shown).toEqual({
      goUp: '⌘↑',
      open: '⌘↓',
      focusSearch: '⌘F',
      goToFolder: '⇧⌘G',
      goHome: '⇧⌘H',
      toggleHidden: '⇧⌘.',
      newFolder: '⇧⌘N',
      viewIcons: '⌘1',
      viewList: '⌘2',
      viewColumns: '⌘3',
      goBack: '⌘[',
      goForward: '⌘]',
      goDesktop: '⇧⌘D',
      goDocuments: '⇧⌘O',
      goDownloads: '⌥⌘L',
      copy: '⌘C',
      cut: '⌘X',
      paste: '⌘V',
      moveHere: '⌥⌘V',
      duplicate: '⌘D',
      copyPath: '⌥⌘C',
      trash: '⌘⌫',
      remove: '⌥⌘⌫',
      menu: '⇧F10 Menu',
    });
  });

  test('声明了的键不在视图自己的按键表里：由外壳的按键分发先找', () => {
    for (const binding of ['Meta+ArrowUp', 'Meta+F', 'Meta+Shift+G', 'Meta+Shift+.', 'Meta+1']) {
      expect(pickerKeyCommand(press(binding), LIST_DIRECTORY)).toBeUndefined();
    }
  });
});

describe('方向键随看法不同', () => {
  test('列表：↑↓ 一项，→ 展开，← 收起', () => {
    expect(pickerKeyCommand(press('ArrowDown'), LIST_FILES)).toEqual({
      kind: 'move',
      step: 'item',
      delta: 1,
      isExtending: false,
    });
    expect(pickerKeyCommand(press('ArrowRight'), LIST_FILES)).toEqual({ kind: 'expand' });
    expect(pickerKeyCommand(press('ArrowLeft'), LIST_FILES)).toEqual({ kind: 'collapse' });
  });

  test('图标：←→ 一格，↑↓ 一行', () => {
    expect(pickerKeyCommand(press('ArrowLeft'), ICONS)).toEqual({
      kind: 'move',
      step: 'item',
      delta: -1,
      isExtending: false,
    });
    expect(pickerKeyCommand(press('ArrowUp'), ICONS)).toEqual({
      kind: 'move',
      step: 'row',
      delta: -1,
      isExtending: false,
    });
  });

  test('分栏：↑↓ 一项，→ 进下一列，← 回上一列', () => {
    expect(pickerKeyCommand(press('ArrowUp'), COLUMNS)).toMatchObject({ kind: 'move', delta: -1 });
    expect(pickerKeyCommand(press('ArrowRight'), COLUMNS)).toEqual({ kind: 'enterColumn' });
    expect(pickerKeyCommand(press('ArrowLeft'), COLUMNS)).toEqual({ kind: 'leaveColumn' });
  });

  test('按着 ⇧ 是扩选', () => {
    expect(pickerKeyCommand(press('Shift+ArrowDown'), LIST_FILES)).toEqual({
      kind: 'move',
      step: 'item',
      delta: 1,
      isExtending: true,
    });
    expect(pickerKeyCommand(press('Shift+ArrowDown'), ICONS)).toEqual({
      kind: 'move',
      step: 'row',
      delta: 1,
      isExtending: true,
    });
  });
});

describe('直接打字', () => {
  test('不带 ⌘、Ctrl、Alt 的单个字符是按字母跳', () => {
    expect(pickerKeyCommand(press('g'), LIST_FILES)).toEqual({ kind: 'typeAhead', key: 'g' });
    expect(pickerKeyCommand(press('Shift+G'), LIST_FILES)).toEqual({ kind: 'typeAhead', key: 'G' });
  });

  test('带 ⌘、Ctrl、Alt 的、不认识的键不做事', () => {
    expect(pickerKeyCommand(press('Ctrl+g'), LIST_FILES)).toBeUndefined();
    expect(pickerKeyCommand(press('Meta+K'), LIST_FILES)).toBeUndefined();
    expect(pickerKeyCommand(press('F5'), LIST_FILES)).toBeUndefined();
  });
});

describe('搜索框里的键', () => {
  test('Esc 先清空再回到列表，交给模型按有没有字决定', () => {
    expect(searchKeyCommand(press('Escape'), { isPathInput: false })).toEqual({
      kind: 'leaveSearch',
    });
  });

  test('打的是路径时 Tab 补全，不是路径时 Tab 照常换焦点', () => {
    expect(searchKeyCommand(press('Tab'), { isPathInput: true })).toEqual({ kind: 'completePath' });
    expect(searchKeyCommand(press('Tab'), { isPathInput: false })).toBeUndefined();
  });

  test('↑↓ 在结果里选，↩ 打开选中的结果', () => {
    expect(searchKeyCommand(press('ArrowDown'), { isPathInput: false })).toEqual({
      kind: 'moveResult',
      delta: 1,
    });
    expect(searchKeyCommand(press('ArrowUp'), { isPathInput: true })).toEqual({
      kind: 'moveResult',
      delta: -1,
    });
    expect(searchKeyCommand(press('Enter'), { isPathInput: true })).toEqual({ kind: 'openResult' });
  });

  test('打字照常进搜索框', () => {
    expect(searchKeyCommand(press('g'), { isPathInput: false })).toBeUndefined();
  });
});

describe('新文件夹的名字框', () => {
  test('↩ 建，Esc 不建，别的照常打字', () => {
    expect(renameKeyCommand(press('Enter'))).toEqual({ kind: 'commitName' });
    expect(renameKeyCommand(press('Escape'))).toEqual({ kind: 'cancelName' });
    expect(renameKeyCommand(press('a'))).toBeUndefined();
  });
});
