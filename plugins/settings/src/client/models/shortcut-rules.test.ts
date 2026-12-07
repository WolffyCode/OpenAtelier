import type { KeyboardSettings, ShortcutGroup } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import {
  checkKey,
  findShortcut,
  isChanged,
  keysOf,
  overlapsOf,
  type LocatedShortcut,
} from './shortcut-rules.ts';

const MAC: KeyboardSettings = { platform: 'mac', overrides: {} };
const shell: ShortcutGroup = {
  owner: 'shell',
  title: '外壳',
  source: 'shell',
  shortcuts: [
    { id: 'shell:searchSettings', title: '在设置里搜索', keys: ['Meta+F'], layer: 'global' },
    { id: 'shell:newCardRight', title: '在右边插一张卡', keys: ['Meta+D'], layer: 'global' },
    { id: 'shell:nextCard', title: '下一张卡', keys: ['Meta+]'], layer: 'global' },
    {
      id: 'shell:toggleFullScreen',
      title: '全屏',
      keys: ['Meta+Enter', 'Meta+Ctrl+F'],
      layer: 'global',
    },
  ],
};
const tree: ShortcutGroup = {
  owner: 'openatelier.agents/tree',
  title: '对话树',
  source: 'component',
  shortcuts: [
    { id: 'openatelier.agents/tree:search', title: '搜索', keys: ['Mod+F'], layer: 'content' },
    {
      id: 'openatelier.agents/tree:archive',
      title: '归档',
      keys: ['Mod+Backspace'],
      layer: 'content',
    },
  ],
};
const picker: ShortcutGroup = {
  owner: 'openatelier.file-picker/picker',
  title: '文件选择器',
  source: 'overlay',
  shortcuts: [
    { id: 'openatelier.file-picker/picker:search', title: '搜索', keys: ['Mod+F'], layer: 'popup' },
  ],
};
const groups = [shell, tree, picker];

function located(id: string) {
  const found = findShortcut(groups, id);
  if (found === undefined) {
    throw new Error(`样例里没有 ${id}`);
  }
  return found;
}

function withOverrides(overrides: KeyboardSettings['overrides']): KeyboardSettings {
  return { platform: 'mac', overrides };
}

const nextCard = located('shell:nextCard');
const fullScreen = located('shell:toggleFullScreen');
const search = located('openatelier.agents/tree:search');
const archive = located('openatelier.agents/tree:archive');

function check(target: LocatedShortcut, key: string, keyboard = MAC) {
  return checkKey({ key, target }, { groups, keyboard });
}

function overlaps(target: LocatedShortcut, overrides: KeyboardSettings['overrides']) {
  return overlapsOf(target, { groups, keyboard: withOverrides(overrides) });
}

describe('生效的键、改没改过（需求 0052）', () => {
  test('Mod 按系统展开；覆盖表里有就用覆盖的', () => {
    expect(keysOf(search.shortcut, MAC)).toEqual(['Meta+F']);
    expect(keysOf(search.shortcut, { platform: 'other', overrides: {} })).toEqual(['Ctrl+F']);
    const overrides = { [search.shortcut.id]: ['Mod+G', 'F3'] };
    expect(keysOf(search.shortcut, withOverrides(overrides))).toEqual(['Meta+G', 'F3']);
  });

  test('手改时把一个键写了两遍、两种写法：只算一个', () => {
    const overrides = { [search.shortcut.id]: ['Mod+F', 'Meta+F', 'F3'] };
    expect(keysOf(search.shortcut, withOverrides(overrides))).toEqual(['Meta+F', 'F3']);
  });

  test('跟默认键不一样才算改过：手写了一份跟默认一样的不算，「不用」算', () => {
    expect(isChanged(search.shortcut, MAC)).toBe(false);
    const { id } = search.shortcut;
    expect(isChanged(search.shortcut, withOverrides({ [id]: ['Meta+F'] }))).toBe(false);
    expect(isChanged(search.shortcut, withOverrides({ [id]: [] }))).toBe(true);
    expect(isChanged(search.shortcut, withOverrides({ [id]: ['Meta+F', 'F3'] }))).toBe(true);
  });
});

describe('这个键能不能给这条快捷键', () => {
  test('没人用的就能用；已经是它自己的不用再加', () => {
    expect(check(nextCard, 'Meta+J')).toEqual({ kind: 'free' });
    expect(check(nextCard, 'Meta+]')).toEqual({ kind: 'already' });
  });

  test.each(['ArrowUp', 'Enter', 'Escape', 'Tab', 'Space', 'Backspace', 'Delete'])(
    '单独的 %s 不行，带上修饰键就行',
    (key) => {
      expect(check(archive, key)).toEqual({ kind: 'refused', reason: 'control-key' });
      expect(check(archive, `Shift+${key}`)).toEqual({ kind: 'free' });
    },
  );

  test('全屏键给不了别人，改成了什么就认什么；全屏自己不受这一条管', () => {
    expect(check(archive, 'Meta+Enter')).toEqual({ kind: 'refused', reason: 'full-screen' });
    const moved = withOverrides({ 'shell:toggleFullScreen': ['Meta+Shift+J'] });
    expect(check(archive, 'Meta+Enter', moved)).toEqual({ kind: 'free' });
    expect(check(archive, 'Meta+Shift+J', moved)).toEqual({
      kind: 'refused',
      reason: 'full-screen',
    });
    expect(check(fullScreen, 'Meta+Enter', moved)).toEqual({ kind: 'free' });
  });

  test('外壳的要带 ⌘、⌃ 或 ⌥，功能键除外；组件的可以是单个字', () => {
    expect(check(nextCard, 'j')).toEqual({ kind: 'refused', reason: 'needs-modifier' });
    expect(check(nextCard, 'Shift+Home')).toEqual({ kind: 'refused', reason: 'needs-modifier' });
    expect(check(nextCard, 'F6')).toEqual({ kind: 'free' });
    expect(check(nextCard, 'Shift+F6')).toEqual({ kind: 'free' });
    expect(check(nextCard, 'Alt+J')).toEqual({ kind: 'free' });
    expect(check(archive, 'j')).toEqual({ kind: 'free' });
  });

  test('编辑文字的键不给外壳，组件可以用', () => {
    expect(check(nextCard, 'Meta+C')).toEqual({ kind: 'refused', reason: 'text-editing' });
    expect(check(archive, 'Meta+C')).toEqual({ kind: 'free' });
  });

  test('同一处已经有人用：说出是谁；别处用着不算', () => {
    expect(check(nextCard, 'Meta+D')).toEqual({ kind: 'taken', holder: shell.shortcuts[1] });
    expect(check(archive, 'Meta+F')).toEqual({ kind: 'taken', holder: search.shortcut });
    expect(check(archive, 'Meta+D')).toEqual({ kind: 'free' });
  });
});

describe('跟别处撞上时归谁', () => {
  test('组件的键盖住外壳的：两边都说得出来', () => {
    const overrides = { [search.shortcut.id]: ['Meta+]'] };
    expect(overlaps(search, overrides)).toEqual([
      { kind: 'covers-shell', key: 'Meta+]', place: '对话树', other: '下一张卡' },
    ]);
    expect(overlaps(nextCard, overrides)).toEqual([
      { kind: 'covered-inside', key: 'Meta+]', place: '对话树', other: '搜索' },
    ]);
  });

  test('两个组件用同一个键互不相干；「在设置里搜索」只在设置里管用，跟卡里的 ⌘F 也不相干', () => {
    expect(overlaps(search, {})).toEqual([]);
    expect(overlaps(located('shell:searchSettings'), {})).toEqual([]);
  });

  test('全屏键在哪都先认它：撞上的组件那一条按不出来，两边都说', () => {
    const overrides = { 'shell:toggleFullScreen': ['Meta+F'] };
    expect(overlaps(search, overrides)).toEqual([
      { kind: 'blocked-by-full-screen', key: 'Meta+F', place: '对话树', other: '全屏' },
    ]);
    expect(overlaps(fullScreen, overrides)).toEqual([
      { kind: 'blocks-inside', key: 'Meta+F', place: '对话树', other: '搜索' },
      { kind: 'blocks-inside', key: 'Meta+F', place: '文件选择器', other: '搜索' },
      { kind: 'duplicate', key: 'Meta+F', place: '外壳', other: '在设置里搜索' },
    ]);
  });

  test('手改出同一处的两条用一个键：说跟谁重了', () => {
    const overrides = { [archive.shortcut.id]: ['Meta+F'] };
    expect(overlaps(archive, overrides)).toEqual([
      { kind: 'duplicate', key: 'Meta+F', place: '对话树', other: '搜索' },
    ]);
  });
});
