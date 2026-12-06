import type { KeyPress } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { keyActionOf, MENU_KEYS, menuLetterOf, ROW_KEYS, SEARCH_BOX_KEYS } from './tree-keys.ts';

interface PressInit {
  readonly code?: string;
  readonly modifiers?: readonly ('Meta' | 'Shift')[];
}

// 模型的类型检查面里没有 DOM，按 KeyPress 的样子拼一次按键
function press(key: string, init: PressInit = {}): KeyPress {
  const pressed = new Set<string>(init.modifiers ?? []);
  return { key, code: init.code ?? '', getModifierState: (modifier) => pressed.has(modifier) };
}

describe('树卡里的键', () => {
  test('行上：方向键、回车、⌘.、⌘⌫、⇧F10 和菜单键', () => {
    expect(keyActionOf(ROW_KEYS, press('ArrowUp'))).toBe('previous');
    expect(keyActionOf(ROW_KEYS, press('ArrowDown'))).toBe('next');
    expect(keyActionOf(ROW_KEYS, press('ArrowRight'))).toBe('expand');
    expect(keyActionOf(ROW_KEYS, press('ArrowLeft'))).toBe('collapse');
    expect(keyActionOf(ROW_KEYS, press('Enter'))).toBe('open');
    expect(keyActionOf(ROW_KEYS, press('.', { code: 'Period', modifiers: ['Meta'] }))).toBe('stop');
    expect(
      keyActionOf(ROW_KEYS, press('Backspace', { code: 'Backspace', modifiers: ['Meta'] })),
    ).toBe('archive');
    expect(keyActionOf(ROW_KEYS, press('Backspace', { code: 'Backspace' }))).toBeUndefined();
    expect(keyActionOf(ROW_KEYS, press('F10', { code: 'F10', modifiers: ['Shift'] }))).toBe('menu');
    expect(keyActionOf(ROW_KEYS, press('ContextMenu'))).toBe('menu');
  });

  test('⇧↩ 是在新的对话卡中打开，不当成 ↩；按着 Shift 的方向键、带 ⌘ 的方向键都不算', () => {
    expect(keyActionOf(ROW_KEYS, press('Enter', { code: 'Enter', modifiers: ['Shift'] }))).toBe(
      'openInNewCard',
    );
    expect(keyActionOf(ROW_KEYS, press('ArrowDown', { modifiers: ['Shift'] }))).toBeUndefined();
    expect(keyActionOf(ROW_KEYS, press('ArrowDown', { modifiers: ['Meta'] }))).toBeUndefined();
    expect(keyActionOf(ROW_KEYS, press('F10', { code: 'F10' }))).toBeUndefined();
  });

  test('Esc 在行上是「返回」，只有已归档视图用它，列表上照旧留给外壳还原放大的卡；在搜索框和菜单里认', () => {
    expect(keyActionOf(ROW_KEYS, press('Escape'))).toBe('back');
    expect(keyActionOf(SEARCH_BOX_KEYS, press('Escape'))).toBe('escape');
    expect(keyActionOf(MENU_KEYS, press('Escape'))).toBe('close');
  });

  test('菜单里按字母：可见的单个字符，统一成大写；带 ⌘ 的、空格、方向键不算', () => {
    expect(menuLetterOf(press('r'))).toBe('R');
    expect(menuLetterOf(press('X', { modifiers: ['Shift'] }))).toBe('X');
    expect(menuLetterOf(press('r', { modifiers: ['Meta'] }))).toBeUndefined();
    expect(menuLetterOf(press(' '))).toBeUndefined();
    expect(menuLetterOf(press('ArrowDown'))).toBeUndefined();
  });
});
