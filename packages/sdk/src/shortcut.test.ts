import { describe, expect, test } from 'vitest';
import {
  effectiveKeys,
  formatShortcut,
  isTextEditingKey,
  isTextEditingShortcut,
  matchesShortcut,
  normalizeShortcut,
  resolveKeyPress,
  resolveShortcut,
  SHELL_SHORTCUT_OWNER,
  SHELL_SHORTCUTS,
  shortcutIdOf,
  shortcutOf,
  type KeyPress,
  type ShortcutLayer,
  type ShortcutScope,
} from './shortcut.ts';

type DomModifier = 'Meta' | 'Control' | 'Alt' | 'Shift';

function press(key: string, code: string, held: readonly DomModifier[] = []): KeyPress {
  return { key, code, getModifierState: (modifier) => held.some((each) => each === modifier) };
}

describe('快捷键的写法（需求 0025、0045）', () => {
  test('修饰键按 Mod、Meta、Ctrl、Alt、Shift 排，大小写统一，带修饰键时字母大写', () => {
    expect(normalizeShortcut('shift+meta+d')).toBe('Meta+Shift+D');
    expect(normalizeShortcut('ctrl+0')).toBe('Ctrl+0');
    expect(normalizeShortcut('Alt+]')).toBe('Alt+]');
    expect(normalizeShortcut('ctrl+shift+=')).toBe('Ctrl+Shift+=');
    expect(normalizeShortcut('shift+mod+f')).toBe('Mod+Shift+F');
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

  test('Mod 在 Mac 上是 ⌘、别的系统上是 Ctrl：按系统展开后再比是不是同一个键', () => {
    expect(resolveShortcut('Mod+Shift+F', 'mac')).toBe('Meta+Shift+F');
    expect(resolveShortcut('Mod+Shift+F', 'other')).toBe('Ctrl+Shift+F');
    expect(resolveShortcut('mod+meta+k', 'mac')).toBe('Meta+K');
    expect(resolveShortcut('+', 'other')).toBe('+');
  });
});

describe('一次按键写成快捷键（录键，需求 0052）', () => {
  test.each([
    ['⌘J', press('j', 'KeyJ', ['Meta']), 'Meta+J'],
    ['⇧⌘]，打出来的是 }', press('}', 'BracketRight', ['Shift', 'Meta']), 'Meta+Shift+]'],
    ['⌥D，打出来的是 ∂', press('∂', 'KeyD', ['Alt']), 'Alt+D'],
    ['⌃⌘↩', press('Enter', 'Enter', ['Control', 'Meta']), 'Meta+Ctrl+Enter'],
    ['⌘空格', press(' ', 'Space', ['Meta']), 'Meta+Space'],
    ['⇧↩', press('Enter', 'Enter', ['Shift']), 'Shift+Enter'],
    ['F5', press('F5', 'F5'), 'F5'],
    ['↩', press('Enter', 'Enter'), 'Enter'],
    ['单个字母', press('j', 'KeyJ'), 'j'],
    ['按着 ⇧ 打出来的字', press('?', 'Slash', ['Shift']), '?'],
    ['+', press('+', 'Equal', ['Shift']), '+'],
  ])('%s：写出来的就认得出这次按键', (_label, keyPress, expected) => {
    expect(shortcutOf(keyPress)).toBe(expected);
    expect(matchesShortcut(expected, keyPress, 'mac')).toBe(true);
  });

  test.each([
    ['只按了修饰键', press('Meta', 'MetaLeft', ['Meta'])],
    ['大写锁定', press('CapsLock', 'CapsLock')],
    ['不认识的键', press('AudioVolumeUp', 'AudioVolumeUp')],
    ['带修饰键但键位不认识', press('§', 'IntlBackslash', ['Meta'])],
    ['死键', press('Dead', 'BracketLeft')],
  ])('%s：不是快捷键', (_label, keyPress) => {
    expect(shortcutOf(keyPress)).toBeUndefined();
  });
});

test('一个快捷键是不是编辑文字的键：按系统认', () => {
  expect(isTextEditingShortcut('Meta+C', 'mac')).toBe(true);
  expect(isTextEditingShortcut('Ctrl+C', 'mac')).toBe(false);
  expect(isTextEditingShortcut('Ctrl+C', 'other')).toBe(true);
  expect(isTextEditingShortcut('Meta+D', 'mac')).toBe(false);
});

describe('一次按键对不对得上', () => {
  test('不带修饰键的按打出来的字符认，按着 Shift 打出来的也算', () => {
    expect(matchesShortcut('+', press('+', 'Equal', ['Shift']), 'mac')).toBe(true);
    expect(matchesShortcut('+', press('+', 'Equal', ['Control']), 'mac')).toBe(false);
  });

  test('带修饰键的按物理键位认，修饰键一个不差：按着 Alt、Shift 打出来的字符变了也认得', () => {
    const mac = 'mac';
    expect(matchesShortcut('Alt+D', press('∂', 'KeyD', ['Alt']), mac)).toBe(true);
    expect(
      matchesShortcut('Meta+Shift+]', press('}', 'BracketRight', ['Meta', 'Shift']), mac),
    ).toBe(true);
    expect(matchesShortcut('Meta+]', press('}', 'BracketRight', ['Meta', 'Shift']), mac)).toBe(
      false,
    );
    expect(matchesShortcut('Ctrl+0', press('0', 'Digit0', ['Control']), mac)).toBe(true);
    expect(matchesShortcut('Ctrl+0', press('0', 'Digit0', ['Control', 'Meta']), mac)).toBe(false);
  });

  test('Mod 按系统认：Mac 上要按 ⌘，别的系统上要按 Ctrl', () => {
    const commandF = press('f', 'KeyF', ['Meta']);
    const controlF = press('f', 'KeyF', ['Control']);
    expect(matchesShortcut('Mod+F', commandF, 'mac')).toBe(true);
    expect(matchesShortcut('Mod+F', controlF, 'mac')).toBe(false);
    expect(matchesShortcut('Mod+F', controlF, 'other')).toBe(true);
    expect(matchesShortcut('Mod+F', commandF, 'other')).toBe(false);
  });

  test('写法里没有 Mod 的在哪个系统上都一样，可以不说系统；写了 Mod 不说就报错', () => {
    expect(matchesShortcut('Shift+ArrowDown', press('ArrowDown', 'ArrowDown', ['Shift']))).toBe(
      true,
    );
    expect(matchesShortcut('Enter', press('Enter', 'Enter'))).toBe(true);
    expect(() => matchesShortcut('Mod+F', press('f', 'KeyF', ['Meta']))).toThrow('写了 Mod');
  });
});

function isZoomIn(event: KeyPress): boolean {
  return SHELL_SHORTCUTS.zoomIn.keys.some((key) => matchesShortcut(key, event));
}

describe('外壳的快捷键', () => {
  test('0025 那 7 组：全局的、作用在焦点卡上的各归一层', () => {
    expect(SHELL_SHORTCUTS.newCardRight).toMatchObject({ layer: 'global', keys: ['Meta+D'] });
    expect(SHELL_SHORTCUTS.toggleFullScreen).toMatchObject({
      layer: 'global',
      keys: ['Meta+Enter', 'Meta+Ctrl+F'],
    });
    expect(SHELL_SHORTCUTS.closeTab).toMatchObject({ layer: 'card', keys: ['Meta+W'] });
    expect(SHELL_SHORTCUTS.toggleMaximize.layer).toBe('card');
  });

  test('打开设置是 ⌘,，在设置里搜索是 ⌘F（需求 0048）', () => {
    expect(SHELL_SHORTCUTS.openSettings).toMatchObject({ layer: 'global', keys: ['Meta+,'] });
    expect(SHELL_SHORTCUTS.searchSettings).toMatchObject({ layer: 'global', keys: ['Meta+F'] });
  });

  test('画布缩放是 ⌘= ⌘- ⌘0，⌘+（按着 Shift 的 =）也算放大（需求 0189）', () => {
    expect(isZoomIn(press('=', 'Equal', ['Meta']))).toBe(true);
    expect(isZoomIn(press('+', 'Equal', ['Meta', 'Shift']))).toBe(true);
    expect(matchesShortcut(SHELL_SHORTCUTS.zoomOut.keys[0], press('-', 'Minus', ['Meta']))).toBe(
      true,
    );
    expect(matchesShortcut(SHELL_SHORTCUTS.zoomReset.keys[0], press('0', 'Digit0', ['Meta']))).toBe(
      true,
    );
    expect(SHELL_SHORTCUTS.zoomReset.layer).toBe('global');
  });

  test('0198 补的几条：⇧⌘T 重开、⇧⌘W 关整张卡归全局和卡层，⌃Tab 切页签，⌘1…⌘8 第几张、⌘9 最后一张画布', () => {
    expect(SHELL_SHORTCUTS.reopenClosed).toMatchObject({ layer: 'global', keys: ['Meta+Shift+T'] });
    expect(SHELL_SHORTCUTS.closeCard).toMatchObject({ layer: 'card', keys: ['Meta+Shift+W'] });
    expect(SHELL_SHORTCUTS.nextTab).toMatchObject({ layer: 'card', keys: ['Ctrl+Tab'] });
    expect(SHELL_SHORTCUTS.previousTab).toMatchObject({ layer: 'card', keys: ['Ctrl+Shift+Tab'] });
    expect(SHELL_SHORTCUTS.switchToCanvas1).toMatchObject({ layer: 'global', keys: ['Meta+1'] });
    expect(SHELL_SHORTCUTS.switchToCanvas8).toMatchObject({ layer: 'global', keys: ['Meta+8'] });
    expect(SHELL_SHORTCUTS.switchToCanvas3.title).toEqual({
      'zh-CN': '切到第 3 张画布',
      en: 'Switch to canvas 3',
    });
    expect(SHELL_SHORTCUTS.switchToLastCanvas).toMatchObject({ layer: 'global', keys: ['Meta+9'] });
  });

  test('0198 的 13 条追加在最后：设置页按这个对象的先后列，原有各条的位置不变', () => {
    const names = Object.keys(SHELL_SHORTCUTS);
    const added = names.slice(names.indexOf('toggleFullScreen') + 1);
    expect(added.slice(0, 13)).toEqual([
      'closeCard',
      'reopenClosed',
      'nextTab',
      'previousTab',
      'switchToCanvas1',
      'switchToCanvas2',
      'switchToCanvas3',
      'switchToCanvas4',
      'switchToCanvas5',
      'switchToCanvas6',
      'switchToCanvas7',
      'switchToCanvas8',
      'switchToLastCanvas',
    ]);
    expect(names.slice(0, names.indexOf('toggleFullScreen') + 1)).toEqual([
      'openSettings',
      'searchSettings',
      'newCardRight',
      'newCardBelow',
      'nextCard',
      'previousCard',
      'toggleMaximize',
      'newTab',
      'closeTab',
      'toggleFullScreen',
    ]);
  });

  test('外壳的键互不重复：同一个键在两条上，有一条永远按不到', () => {
    const keys = Object.values(SHELL_SHORTCUTS).flatMap((shortcut) =>
      shortcut.keys.map((key) => resolveShortcut(key, 'mac')),
    );
    expect(new Set(keys).size).toBe(keys.length);
  });

  test('每条都有中英文的显示名，互不重名：快捷键清单里列的就是它（需求 0048）', () => {
    const titles = Object.values(SHELL_SHORTCUTS).map((shortcut) => shortcut.title);
    expect(new Set(titles.map((title) => title['zh-CN'])).size).toBe(titles.length);
    expect(new Set(titles.map((title) => title.en)).size).toBe(titles.length);
  });

  test('完整 id：外壳的写成 shell:<名字>，组件和弹层的写成 <所属>:<名字>', () => {
    expect(shortcutIdOf(SHELL_SHORTCUT_OWNER, 'closeTab')).toBe('shell:closeTab');
    expect(shortcutIdOf('openatelier.agent-tree/tree', 'search')).toBe(
      'openatelier.agent-tree/tree:search',
    );
  });
});

describe('生效的键', () => {
  const id = 'openatelier.file-picker/picker:toggleHidden';
  const defaults = ['Mod+Shift+.'];

  test('覆盖表里没有这一条就用默认键', () => {
    expect(effectiveKeys(id, defaults, {})).toEqual(defaults);
  });

  test('覆盖表里有就换成它；记成空的是「不用」', () => {
    expect(effectiveKeys(id, defaults, { [id]: ['Mod+H'] })).toEqual(['Mod+H']);
    expect(effectiveKeys(id, defaults, { [id]: [] })).toEqual([]);
  });
});

describe('编辑文字的键（需求 0045）', () => {
  test('全选、拷贝、粘贴、剪切、撤销、重做、删到行首、按词和到头移动都归文字框', () => {
    const mac = 'mac';
    expect(isTextEditingKey(press('a', 'KeyA', ['Meta']), mac)).toBe(true);
    expect(isTextEditingKey(press('z', 'KeyZ', ['Meta', 'Shift']), mac)).toBe(true);
    expect(isTextEditingKey(press('Backspace', 'Backspace', ['Meta']), mac)).toBe(true);
    expect(isTextEditingKey(press('Backspace', 'Backspace', ['Alt']), mac)).toBe(true);
    expect(isTextEditingKey(press('ArrowUp', 'ArrowUp', ['Meta']), mac)).toBe(true);
    expect(isTextEditingKey(press('ArrowLeft', 'ArrowLeft', ['Alt', 'Shift']), mac)).toBe(true);
  });

  test('别的组合键不是：⌘F、⇧⌘G、⌃↩ 在文字框里照样能当快捷键', () => {
    const mac = 'mac';
    expect(isTextEditingKey(press('f', 'KeyF', ['Meta']), mac)).toBe(false);
    expect(isTextEditingKey(press('g', 'KeyG', ['Meta', 'Shift']), mac)).toBe(false);
    expect(isTextEditingKey(press('Enter', 'Enter', ['Control']), mac)).toBe(false);
  });

  test('别的系统上编辑键按 Ctrl', () => {
    expect(isTextEditingKey(press('c', 'KeyC', ['Control']), 'other')).toBe(true);
    expect(isTextEditingKey(press('c', 'KeyC', ['Meta']), 'other')).toBe(false);
  });
});

describe('显示用的字', () => {
  test('Mac 上照菜单的写法：⌃⌥⇧⌘ 在前，方向键、回车、删除写成符号', () => {
    expect(formatShortcut('Mod+Shift+.', 'mac')).toBe('⇧⌘.');
    expect(formatShortcut('Meta+Ctrl+F', 'mac')).toBe('⌃⌘F');
    expect(formatShortcut('Ctrl+Enter', 'mac')).toBe('⌃↩');
    expect(formatShortcut('Mod+Backspace', 'mac')).toBe('⌘⌫');
    expect(formatShortcut('Mod+ArrowUp', 'mac')).toBe('⌘↑');
    expect(formatShortcut('Shift+F10', 'mac')).toBe('⇧F10');
  });

  test('别的系统用加号连起来', () => {
    expect(formatShortcut('Mod+Shift+.', 'other')).toBe('Ctrl+Shift+.');
    expect(formatShortcut('Mod+1', 'other')).toBe('Ctrl+1');
    expect(formatShortcut('Shift+Enter', 'other')).toBe('Shift+Enter');
  });
});

/** 一层：声明了 `keys` 这几个键的一条快捷键，接住时记进 `ran`。 */
function scope(
  layer: ShortcutLayer,
  keys: readonly string[],
  isBlocking = false,
): ShortcutScope & { readonly ran: string[] } {
  const ran: string[] = [];
  const id = `${layer}:x`;
  return { layer, isBlocking, ran, bindings: [{ id, keys, run: () => ran.push(id) }] };
}

describe('一次按键归哪一层（需求 0045）', () => {
  const mac = { platform: 'mac', isEditing: false } as const;
  const commandW = press('w', 'KeyW', ['Meta']);

  test('从里往外找，第一个声明了这个键的那一层接住：里层盖住外层', () => {
    const content = scope('content', ['Meta+W']);
    const card = scope('card', ['Meta+W']);
    const resolution = resolveKeyPress([content, card], commandW, mac);
    expect(resolution).toEqual({ kind: 'run', binding: content.bindings[0] });
  });

  test('里层没声明就往外走；都没声明就照常交出去', () => {
    const content = scope('content', ['Meta+F']);
    const card = scope('card', ['Meta+W']);
    expect(resolveKeyPress([content, card], commandW, mac)).toEqual({
      kind: 'run',
      binding: card.bindings[0],
    });
    expect(resolveKeyPress([content], commandW, mac)).toEqual({ kind: 'pass' });
  });

  test('弹层开着时它没声明的键不往外走：外层声明了的组合键截下、不做事，单键照常交给弹层自己', () => {
    const popup = scope('popup', ['Meta+ArrowUp'], true);
    const card = scope('card', ['Meta+W', 'x']);
    expect(resolveKeyPress([popup, card], commandW, mac)).toEqual({ kind: 'swallow' });
    expect(resolveKeyPress([popup, card], press('x', 'KeyX'), mac)).toEqual({ kind: 'pass' });
  });

  test('光标在文字框里：单键是打字、编辑文字的键归文字框，都不算；别的组合键照样算', () => {
    const editing = { platform: 'mac', isEditing: true } as const;
    const content = scope('content', ['x', 'Meta+A', 'Meta+F']);
    expect(resolveKeyPress([content], press('x', 'KeyX'), editing)).toEqual({ kind: 'pass' });
    expect(resolveKeyPress([content], press('a', 'KeyA', ['Meta']), editing)).toEqual({
      kind: 'pass',
    });
    expect(resolveKeyPress([content], press('f', 'KeyF', ['Meta']), editing)).toEqual({
      kind: 'run',
      binding: content.bindings[0],
    });
  });
});
