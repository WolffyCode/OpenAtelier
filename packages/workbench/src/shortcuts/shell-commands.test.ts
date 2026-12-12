// 外壳的命令按主人拆成四张表（需求 0264）：合起来照旧是 0025、0048、0189、0198 定的那些键，互不重复、互不重名
import { matchesShortcut, resolveShortcut, type KeyPress } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { CANVAS_COMMANDS } from '../canvas/canvas-commands.ts';
import { ISLAND_COMMANDS } from '../island/island-commands.ts';
import { SETTINGS_COMMANDS } from '../settings/settings-commands.ts';
import { KERNEL_COMMANDS } from './kernel-commands.ts';

const ALL_COMMANDS = {
  ...KERNEL_COMMANDS,
  ...SETTINGS_COMMANDS,
  ...CANVAS_COMMANDS,
  ...ISLAND_COMMANDS,
};

type DomModifier = 'Meta' | 'Control' | 'Alt' | 'Shift';

function press(key: string, code: string, held: readonly DomModifier[] = []): KeyPress {
  return { key, code, getModifierState: (modifier) => held.some((each) => each === modifier) };
}

function isZoomIn(event: KeyPress): boolean {
  return ALL_COMMANDS.zoomIn.keys.some((key) => matchesShortcut(key, event));
}

describe('外壳的命令', () => {
  test('0025 那 7 组：全局的、作用在焦点卡上的各归一层', () => {
    expect(ALL_COMMANDS.newCardRight).toMatchObject({ layer: 'global', keys: ['Meta+D'] });
    expect(ALL_COMMANDS.toggleFullScreen).toMatchObject({
      layer: 'global',
      keys: ['Meta+Enter', 'Meta+Ctrl+F'],
    });
    expect(ALL_COMMANDS.closeTab).toMatchObject({ layer: 'card', keys: ['Meta+W'] });
    expect(ALL_COMMANDS.toggleMaximize.layer).toBe('card');
  });

  test('打开设置是 ⌘,，在设置里搜索是 ⌘F（需求 0048）', () => {
    expect(ALL_COMMANDS.openSettings).toMatchObject({ layer: 'global', keys: ['Meta+,'] });
    expect(ALL_COMMANDS.searchSettings).toMatchObject({ layer: 'global', keys: ['Meta+F'] });
  });

  test('画布缩放是 ⌘= ⌘- ⌘0，⌘+（按着 Shift 的 =）也算放大（需求 0189）', () => {
    expect(isZoomIn(press('=', 'Equal', ['Meta']))).toBe(true);
    expect(isZoomIn(press('+', 'Equal', ['Meta', 'Shift']))).toBe(true);
    expect(ALL_COMMANDS.zoomOut.keys).toEqual(['Meta+-']);
    expect(matchesShortcut('Meta+-', press('-', 'Minus', ['Meta']))).toBe(true);
    expect(ALL_COMMANDS.zoomReset.keys).toEqual(['Meta+0']);
    expect(matchesShortcut('Meta+0', press('0', 'Digit0', ['Meta']))).toBe(true);
    expect(ALL_COMMANDS.zoomReset.layer).toBe('global');
  });

  test('0198 补的几条：⇧⌘T 重开、⇧⌘W 关整张卡归全局和卡层，⌃Tab 切页签，⌘1…⌘8 第几张、⌘9 最后一张画布', () => {
    expect(ALL_COMMANDS.reopenClosed).toMatchObject({ layer: 'global', keys: ['Meta+Shift+T'] });
    expect(ALL_COMMANDS.closeCard).toMatchObject({ layer: 'card', keys: ['Meta+Shift+W'] });
    expect(ALL_COMMANDS.nextTab).toMatchObject({ layer: 'card', keys: ['Ctrl+Tab'] });
    expect(ALL_COMMANDS.previousTab).toMatchObject({ layer: 'card', keys: ['Ctrl+Shift+Tab'] });
    expect(ALL_COMMANDS.switchToCanvas1).toMatchObject({ layer: 'global', keys: ['Meta+1'] });
    expect(ALL_COMMANDS.switchToCanvas8).toMatchObject({ layer: 'global', keys: ['Meta+8'] });
    expect(ALL_COMMANDS.switchToCanvas3.title).toEqual({
      'zh-CN': '切到第 3 张画布',
      en: 'Switch to canvas 3',
    });
    expect(ALL_COMMANDS.switchToLastCanvas).toMatchObject({ layer: 'global', keys: ['Meta+9'] });
  });

  test('按主人拆开以后画布那一组照原来的先后：快捷键清单按登记的先后列（需求 0264）', () => {
    expect(Object.keys(CANVAS_COMMANDS).slice(0, 4)).toEqual([
      'newCardRight',
      'newCardBelow',
      'nextCard',
      'previousCard',
    ]);
    expect(Object.keys(CANVAS_COMMANDS)).toHaveLength(26);
  });

  test('外壳的键互不重复：同一个键在两条上，有一条永远按不到', () => {
    const keys = Object.values(ALL_COMMANDS).flatMap((shortcut) =>
      shortcut.keys.map((key) => resolveShortcut(key, 'mac')),
    );
    expect(Object.keys(ALL_COMMANDS)).toHaveLength(30);
    expect(new Set(keys).size).toBe(keys.length);
  });

  test('每条都有中英文的显示名，互不重名：快捷键清单里列的就是它（需求 0048）', () => {
    const titles = Object.values(ALL_COMMANDS).map((shortcut) => shortcut.title);
    expect(new Set(titles.map((title) => title['zh-CN'])).size).toBe(titles.length);
    expect(new Set(titles.map((title) => title.en)).size).toBe(titles.length);
  });
});
