import { describe, expect, test } from 'vitest';
import {
  isShellShortcut,
  matchesShortcut,
  normalizeShortcut,
  shellShortcutOf,
  type KeyPress,
} from './shortcut.ts';

type DomModifier = 'Meta' | 'Control' | 'Alt' | 'Shift';

function press(key: string, code: string, held: readonly DomModifier[] = []): KeyPress {
  return { key, code, getModifierState: (modifier) => held.some((each) => each === modifier) };
}

describe('快捷键的写法（需求 0025）', () => {
  test('修饰键按 Meta、Ctrl、Alt、Shift 排，大小写统一，带修饰键时字母大写', () => {
    expect(normalizeShortcut('shift+meta+d')).toBe('Meta+Shift+D');
    expect(normalizeShortcut('ctrl+0')).toBe('Ctrl+0');
    expect(normalizeShortcut('Alt+]')).toBe('Alt+]');
    expect(normalizeShortcut('ctrl+shift+=')).toBe('Ctrl+Shift+=');
    expect(normalizeShortcut('+')).toBe('+');
    expect(normalizeShortcut('a')).toBe('a');
  });

  test('修饰键不认识、写重了、缺了键、带修饰键时键不认识，都报错', () => {
    expect(() => normalizeShortcut('Cmd+D')).toThrow('Cmd 不是修饰键');
    expect(() => normalizeShortcut('Ctrl+Ctrl+D')).toThrow('写重了');
    expect(() => normalizeShortcut('Ctrl+')).toThrow('缺了键');
    expect(() => normalizeShortcut('Ctrl++')).toThrow('多了一个 +');
    expect(() => normalizeShortcut('Alt+∂')).toThrow('∂ 不是能认的键');
  });
});

describe('一次按键对不对得上', () => {
  test('不带修饰键的按打出来的字符认，按着 Shift 打出来的也算', () => {
    expect(matchesShortcut('+', press('+', 'Equal', ['Shift']))).toBe(true);
    expect(matchesShortcut('+', press('+', 'Equal', ['Control']))).toBe(false);
  });

  test('带修饰键的按物理键位认，修饰键一个不差：按着 Alt、Shift 打出来的字符变了也认得', () => {
    expect(matchesShortcut('Alt+D', press('∂', 'KeyD', ['Alt']))).toBe(true);
    expect(matchesShortcut('Meta+Shift+]', press('}', 'BracketRight', ['Meta', 'Shift']))).toBe(
      true,
    );
    expect(matchesShortcut('Meta+]', press('}', 'BracketRight', ['Meta', 'Shift']))).toBe(false);
    expect(matchesShortcut('Ctrl+0', press('0', 'Digit0', ['Control']))).toBe(true);
    expect(matchesShortcut('Ctrl+0', press('0', 'Digit0', ['Control', 'Meta']))).toBe(false);
  });
});

describe('外壳占用的键', () => {
  test('认得出是外壳的哪个快捷键；编辑键、Ctrl+D 不是外壳的', () => {
    expect(shellShortcutOf(press('d', 'KeyD', ['Meta']))).toBe('newCardRight');
    expect(shellShortcutOf(press('D', 'KeyD', ['Meta', 'Shift']))).toBe('newCardBelow');
    expect(shellShortcutOf(press('Enter', 'Enter', ['Meta']))).toBe('toggleFullScreen');
    expect(shellShortcutOf(press('f', 'KeyF', ['Meta', 'Control']))).toBe('toggleFullScreen');
    expect(shellShortcutOf(press('Enter', 'Enter', ['Meta', 'Shift']))).toBe('toggleMaximize');
    expect(shellShortcutOf(press('[', 'BracketLeft', ['Meta']))).toBe('previousCard');
    expect(shellShortcutOf(press('c', 'KeyC', ['Meta']))).toBeUndefined();
    expect(shellShortcutOf(press('d', 'KeyD', ['Control']))).toBeUndefined();
  });

  test('写法规整完一样就算外壳的键', () => {
    expect(isShellShortcut('meta+w')).toBe(true);
    expect(isShellShortcut('Ctrl+Meta+F')).toBe(true);
    expect(isShellShortcut('Meta+S')).toBe(false);
  });
});
