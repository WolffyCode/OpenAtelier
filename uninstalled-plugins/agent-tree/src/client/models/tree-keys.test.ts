import type { KeyPress } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { keyActionOf, ROW_KEYS, SEARCH_BOX_KEYS, TREE_SHORTCUT_KEYS } from './tree-keys.ts';

interface PressInit {
  readonly code?: string;
  readonly modifiers?: readonly ('Meta' | 'Shift')[];
}

// 模型的类型检查面里没有 DOM，按 KeyPress 的样子拼一次按键
function press(key: string, init: PressInit = {}): KeyPress {
  const pressed = new Set<string>(init.modifiers ?? []);
  return { key, code: init.code ?? '', getModifierState: (modifier) => pressed.has(modifier) };
}

describe('agent对话树里的键', () => {
  test('行上：方向键、回车由视图自己认', () => {
    expect(keyActionOf(ROW_KEYS, press('ArrowUp'))).toBe('previous');
    expect(keyActionOf(ROW_KEYS, press('ArrowDown'))).toBe('next');
    expect(keyActionOf(ROW_KEYS, press('ArrowRight'))).toBe('expand');
    expect(keyActionOf(ROW_KEYS, press('ArrowLeft'))).toBe('collapse');
    expect(keyActionOf(ROW_KEYS, press('Enter'))).toBe('open');
  });

  test('按着 Shift 的回车和方向键、带 ⌘ 的方向键不当成单按；⌘.、⌘⌫、⇧F10 是声明的快捷键，不在这张表里（需求 0045）', () => {
    expect(
      keyActionOf(ROW_KEYS, press('Enter', { code: 'Enter', modifiers: ['Shift'] })),
    ).toBeUndefined();
    expect(keyActionOf(ROW_KEYS, press('ArrowDown', { modifiers: ['Shift'] }))).toBeUndefined();
    expect(keyActionOf(ROW_KEYS, press('ArrowDown', { modifiers: ['Meta'] }))).toBeUndefined();
    expect(
      keyActionOf(ROW_KEYS, press('.', { code: 'Period', modifiers: ['Meta'] })),
    ).toBeUndefined();
    expect(
      keyActionOf(ROW_KEYS, press('F10', { code: 'F10', modifiers: ['Shift'] })),
    ).toBeUndefined();
  });

  test('agent对话树声明的快捷键：搜索、新对话，和作用在选中那一行上的四条', () => {
    expect(TREE_SHORTCUT_KEYS).toEqual({
      search: ['Mod+F'],
      newConversation: ['Mod+Shift+O'],
      openInNewCard: ['Shift+Enter'],
      stop: ['Mod+.'],
      archive: ['Mod+Backspace'],
      rowMenu: ['Shift+F10', 'ContextMenu'],
    });
  });

  test('Esc 在行上是「返回」，只有已归档视图用它，列表上照旧留给外壳还原放大的卡；在搜索框里认', () => {
    expect(keyActionOf(ROW_KEYS, press('Escape'))).toBe('back');
    expect(keyActionOf(SEARCH_BOX_KEYS, press('Escape'))).toBe('escape');
  });
});
