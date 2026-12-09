// 快捷键模型的规则（需求 0025、0045）：写法、一次按键对不对得上、生效的键、显示用的字，和外壳自己的快捷键。
// 外壳、卡片、Mac 客户端主进程、浏览器页面都按这一份认键，所以这个文件不依赖任何东西：主进程经子路径
// `@openatelier/sdk/shortcut` 只拿它，不用把整个 sdk 拉进去。类型导入运行时不存在，不算
import type { LocalizedText } from '@openatelier/protocol';

/**
 * 一次按键。浏览器的 `KeyboardEvent`（React 的也是）直接就是；Electron 的 `Input` 包一层。
 * 修饰键用 DOM 标准的 `getModifierState` 问，名字照 DOM：`Meta`、`Control`、`Alt`、`Shift`。
 */
export interface KeyPress {
  readonly key: string;
  readonly code: string;
  getModifierState(modifier: string): boolean;
}

/** 按哪个系统的习惯认键、写字：写法里的 `Mod` 在 Mac 上是 ⌘，在别的系统上是 Ctrl。 */
export type KeyboardPlatform = 'mac' | 'other';

/**
 * 快捷键属于哪一层，按键从里往外找：弹层 → 页签内容 → 焦点卡 → 全局，第一个声明了这个键的那一层接住（需求 0045）。
 */
export type ShortcutLayer = 'global' | 'card' | 'content' | 'popup';

/** 用户改过的键：完整 id → 换成哪几个键；空数组是「不用」，没有这一项就用默认键。 */
export type ShortcutOverrides = Readonly<Record<string, readonly string[]>>;

/** 按哪个系统认键，和用户改过的键：页面的按键分发、两个全屏入口（浏览器页面、Mac 客户端主进程）都按这一份。 */
export interface KeyboardSettings {
  readonly platform: KeyboardPlatform;
  readonly overrides: ShortcutOverrides;
}

interface ShellShortcutSpec {
  /** 快捷键清单、按钮提示上的名字。 */
  readonly title: LocalizedText;
  readonly layer: 'global' | 'card';
  readonly keys: readonly string[];
}

/** ⌘1…⌘8 切到第几张画布：照浏览器切第几个标签，一张一条，用户能各自改键（需求 0198）。 */
function canvasAtPosition(position: string): ShellShortcutSpec {
  return {
    title: { 'zh-CN': `切到第 ${position} 张画布`, en: `Switch to canvas ${position}` },
    layer: 'global',
    keys: [`Meta+${position}`],
  };
}

/**
 * 外壳自己的快捷键（需求 0025、0048、0189、0191、0195、0198）：名字 → 显示名、属于哪层、默认键。键位照 iTerm2、Ghostty（⌘D 向右分屏、⇧⌘D 向下、
 * ⇧⌘↩ 放大当前分屏、⌘↩ 全屏、⌘] ⌘[ 切分屏、⌘T 新标签、⌘W 关），⌃⌘F 全屏照 macOS 和 openidea，⌘, 打开设置照 macOS，
 * ⇧⌘T 重开、⌃Tab ⌃⇧Tab 切标签、⌘1…⌘9 切第几个照浏览器（画布对应浏览器的标签），⌘= ⌘- ⌘0 画布缩放照系统和浏览器，⌘\ 藏起浮层照 Figma。
 * 只写 Mac 的键位：Windows 的键位以后再定，免得 Ctrl+D 撞上终端。快捷键清单按这里的先后列。
 */
export const SHELL_SHORTCUTS = {
  openSettings: {
    title: { 'zh-CN': '打开设置，再按一次回来', en: 'Open settings, press again to go back' },
    layer: 'global',
    keys: ['Meta+,'],
  },
  // 只在设置开着时算：画布上的 ⌘F 归有焦点的卡
  searchSettings: {
    title: { 'zh-CN': '在设置里搜索', en: 'Search in settings' },
    layer: 'global',
    keys: ['Meta+F'],
  },
  newCardRight: {
    title: { 'zh-CN': '在右边插一张卡', en: 'Insert a card to the right' },
    layer: 'global',
    keys: ['Meta+D'],
  },
  newCardBelow: {
    title: { 'zh-CN': '在下面插一张卡', en: 'Insert a card below' },
    layer: 'global',
    keys: ['Meta+Shift+D'],
  },
  nextCard: {
    title: { 'zh-CN': '下一张卡', en: 'Next card' },
    layer: 'global',
    keys: ['Meta+]'],
  },
  previousCard: {
    title: { 'zh-CN': '上一张卡', en: 'Previous card' },
    layer: 'global',
    keys: ['Meta+['],
  },
  toggleMaximize: {
    title: { 'zh-CN': '放大或还原当前卡', en: 'Maximize or restore the current card' },
    layer: 'card',
    keys: ['Meta+Shift+Enter'],
  },
  newTab: {
    title: { 'zh-CN': '新页签', en: 'New tab' },
    layer: 'card',
    keys: ['Meta+T'],
  },
  closeTab: {
    title: { 'zh-CN': '关页签', en: 'Close tab' },
    layer: 'card',
    keys: ['Meta+W'],
  },
  toggleFullScreen: {
    title: { 'zh-CN': '全屏', en: 'Full screen' },
    layer: 'global',
    keys: ['Meta+Enter', 'Meta+Ctrl+F'],
  },
  closeCard: {
    title: { 'zh-CN': '关掉整张卡', en: 'Close the whole card' },
    layer: 'card',
    keys: ['Meta+Shift+W'],
  },
  reopenClosed: {
    title: { 'zh-CN': '重新打开刚关的页签或卡', en: 'Reopen the last closed tab or card' },
    layer: 'global',
    keys: ['Meta+Shift+T'],
  },
  // 带着 ⌃，光标在文字框里也能切（需求 0198）
  nextTab: {
    title: { 'zh-CN': '下一个页签', en: 'Next tab' },
    layer: 'card',
    keys: ['Ctrl+Tab'],
  },
  previousTab: {
    title: { 'zh-CN': '上一个页签', en: 'Previous tab' },
    layer: 'card',
    keys: ['Ctrl+Shift+Tab'],
  },
  switchToCanvas1: canvasAtPosition('1'),
  switchToCanvas2: canvasAtPosition('2'),
  switchToCanvas3: canvasAtPosition('3'),
  switchToCanvas4: canvasAtPosition('4'),
  switchToCanvas5: canvasAtPosition('5'),
  switchToCanvas6: canvasAtPosition('6'),
  switchToCanvas7: canvasAtPosition('7'),
  switchToCanvas8: canvasAtPosition('8'),
  // ⌘9 照浏览器：不管有几张，都是最后一张
  switchToLastCanvas: {
    title: { 'zh-CN': '切到最后一张画布', en: 'Switch to the last canvas' },
    layer: 'global',
    keys: ['Meta+9'],
  },
  // 画布缩放（需求 0189）：照系统和浏览器的放大、缩小、实际大小；⌘+ 要按住 Shift 才打得出，两种都认
  zoomIn: {
    title: { 'zh-CN': '画布放大一档', en: 'Zoom the canvas in' },
    layer: 'global',
    keys: ['Meta+=', 'Meta+Shift+='],
  },
  zoomOut: {
    title: { 'zh-CN': '画布缩小一档', en: 'Zoom the canvas out' },
    layer: 'global',
    keys: ['Meta+-'],
  },
  zoomReset: {
    title: { 'zh-CN': '画布回到 100%', en: 'Reset the canvas to 100%' },
    layer: 'global',
    keys: ['Meta+0'],
  },
  // 照 Figma 藏界面的键；收起来留一个圆点能点回来，照 tldraw 专注模式（需求 0195）
  hideOverlays: {
    title: {
      'zh-CN': '藏起浮层，再按一次回来',
      en: 'Hide overlays, press again to bring them back',
    },
    layer: 'global',
    keys: ['Meta+\\'],
  },
  // 找卡（需求 0191）：⇧1 ⇧2 照 tldraw、Figma，加上 ⌘ 是因为焦点多在文字框里，⇧1 会打出「!」
  showAllCards: {
    title: { 'zh-CN': '看全部卡片', en: 'Show all cards' },
    layer: 'global',
    keys: ['Meta+Shift+1'],
  },
  frameCard: {
    title: { 'zh-CN': '对准当前卡', en: 'Frame the current card' },
    layer: 'card',
    keys: ['Meta+Shift+2'],
  },
  findCards: {
    title: { 'zh-CN': '找卡片', en: 'Find cards' },
    layer: 'global',
    keys: ['Meta+E'],
  },
} as const satisfies Record<string, ShellShortcutSpec>;

/** 外壳的一个快捷键的名字。 */
export type ShellShortcut = keyof typeof SHELL_SHORTCUTS;

/** 外壳的快捷键的完整 id 用的所属名：`shell:<名字>`。 */
export const SHELL_SHORTCUT_OWNER = 'shell';

const ID_SEPARATOR = ':';

/** 一条快捷键的完整 id：`<所属>:<名字>`，所属是组件、弹层的类型 id，外壳的是 {@link SHELL_SHORTCUT_OWNER}。 */
export function shortcutIdOf(owner: string, localId: string): string {
  return `${owner}${ID_SEPARATOR}${localId}`;
}

/** 生效的键：覆盖表里有这条快捷键就用覆盖的（空的是「不用」），没有就用默认键。 */
export function effectiveKeys(
  id: string,
  defaults: readonly string[],
  overrides: ShortcutOverrides,
): readonly string[] {
  return overrides[id] ?? defaults;
}

// 写法里修饰键按这个顺序排；Mod 按系统换成 Meta 或 Ctrl
const MODIFIERS = ['Mod', 'Meta', 'Ctrl', 'Alt', 'Shift'] as const;
type Modifier = (typeof MODIFIERS)[number];
type PhysicalModifier = Exclude<Modifier, 'Mod'>;
const PHYSICAL_MODIFIERS: readonly PhysicalModifier[] = ['Meta', 'Ctrl', 'Alt', 'Shift'];
const MOD_BY_PLATFORM: Readonly<Record<KeyboardPlatform, PhysicalModifier>> = {
  mac: 'Meta',
  other: 'Ctrl',
};
// 写法里的修饰键在 DOM 的 getModifierState 里叫什么
const DOM_MODIFIER_NAMES: Readonly<Record<PhysicalModifier, string>> = {
  Meta: 'Meta',
  Ctrl: 'Control',
  Alt: 'Alt',
  Shift: 'Shift',
};

// 带修饰键时按物理键位认：按住 Alt、Shift 时 `key` 会变成别的字符（⌥D 是 ∂、⇧] 是 }），`code` 不变
const PUNCTUATION_BY_CODE: Readonly<Record<string, string>> = {
  BracketLeft: '[',
  BracketRight: ']',
  Minus: '-',
  Equal: '=',
  Comma: ',',
  Period: '.',
  Slash: '/',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Backquote: '`',
  NumpadEnter: 'Enter',
};
const ARROW_KEYS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'] as const;
const NAMED_KEYS: ReadonlySet<string> = new Set([
  'Enter',
  'Escape',
  'Tab',
  'Space',
  'Backspace',
  'Delete',
  ...ARROW_KEYS,
  'Home',
  'End',
  'PageUp',
  'PageDown',
]);
const PUNCTUATION_KEYS: ReadonlySet<string> = new Set(Object.values(PUNCTUATION_BY_CODE));
const LETTER_CODE = /^Key([A-Z])$/;
const DIGIT_CODE = /^Digit(\d)$/;
const FUNCTION_KEY = /^F([1-9]|1[0-2])$/;
const SINGLE_LETTER_OR_DIGIT = /^[a-z0-9]$/i;

interface ParsedShortcut {
  readonly modifiers: ReadonlySet<Modifier>;
  readonly key: string;
}

/** 物理键位在写法里叫什么；不认识的键是 `undefined`。 */
function physicalKeyOf(code: string): string | undefined {
  const letterOrDigit = LETTER_CODE.exec(code)?.[1] ?? DIGIT_CODE.exec(code)?.[1];
  if (letterOrDigit !== undefined) {
    return letterOrDigit;
  }
  const isNamed = NAMED_KEYS.has(code) || FUNCTION_KEY.test(code);
  return isNamed ? code : PUNCTUATION_BY_CODE[code];
}

/** 带修饰键的写法里，键名规整成什么；写的不是能按物理键位认的键时是 `undefined`。 */
function canonicalPhysicalKey(key: string): string | undefined {
  if (SINGLE_LETTER_OR_DIGIT.test(key)) {
    return key.toUpperCase();
  }
  const isKnown = NAMED_KEYS.has(key) || FUNCTION_KEY.test(key) || PUNCTUATION_KEYS.has(key);
  return isKnown ? key : undefined;
}

function modifierNamed(name: string, binding: string): Modifier {
  const modifier = MODIFIERS.find((each) => each.toLowerCase() === name.toLowerCase());
  if (modifier === undefined) {
    throw new Error(
      `快捷键 ${binding} 写得不对：${name} 不是修饰键（Mod、Meta、Ctrl、Alt、Shift）`,
    );
  }
  return modifier;
}

// 单独一个 + 是键本身；组合键里 + 只是分隔符，要用 + 那个键就写它的物理键位（`Ctrl+Shift+=`）
const PLUS_KEY = '+';

function parseShortcut(binding: string): ParsedShortcut {
  if (binding === PLUS_KEY) {
    return { modifiers: new Set(), key: binding };
  }
  const segments = binding.split(PLUS_KEY);
  const key = segments.at(-1) ?? '';
  const modifierNames = segments.slice(0, -1);
  if (segments.includes('')) {
    throw new Error(`快捷键 ${binding} 写得不对：缺了键，或者多了一个 +`);
  }
  const modifiers = new Set(modifierNames.map((name) => modifierNamed(name, binding)));
  if (modifiers.size !== modifierNames.length) {
    throw new Error(`快捷键 ${binding} 写得不对：修饰键写重了`);
  }
  if (modifiers.size === 0) {
    return { modifiers, key };
  }
  const physicalKey = canonicalPhysicalKey(key);
  if (physicalKey === undefined) {
    throw new Error(`快捷键 ${binding} 写得不对：带修饰键时 ${key} 不是能认的键`);
  }
  return { modifiers, key: physicalKey };
}

/** 这个系统上实际要按的修饰键：`Mod` 换成 ⌘ 或 Ctrl。写了 `Mod` 又没说是哪个系统就没法认。 */
function physicalModifiersOf(
  shortcut: ParsedShortcut,
  platform: KeyboardPlatform | undefined,
): ReadonlySet<PhysicalModifier> {
  const modifiers = [...shortcut.modifiers].map((modifier) => {
    if (modifier !== 'Mod') {
      return modifier;
    }
    if (platform === undefined) {
      throw new Error('快捷键写了 Mod，要说明是哪个系统才认得出是 ⌘ 还是 Ctrl');
    }
    return MOD_BY_PLATFORM[platform];
  });
  return new Set(modifiers);
}

/**
 * 把一个快捷键的写法规整成统一的样子：修饰键按 `Mod`、`Meta`、`Ctrl`、`Alt`、`Shift` 排，大小写统一，带修饰键时字母大写。
 * 两个写法规整完一样，就是同一个键；`Mod` 不展开，要比在某个系统上是不是同一个键用 {@link resolveShortcut}。
 * @throws 写法不对时：修饰键不认识或写重了、缺了键、带修饰键时键不认识（组合键里的 + 要写成 `Shift+=`）
 */
export function normalizeShortcut(binding: string): string {
  const { modifiers, key } = parseShortcut(binding);
  return [...MODIFIERS.filter((modifier) => modifiers.has(modifier)), key].join(PLUS_KEY);
}

/**
 * 这个写法在某个系统上实际是哪个键：`Mod` 展开成 `Meta` 或 `Ctrl`，再照 {@link normalizeShortcut} 规整。
 * @throws 写法不对时
 */
export function resolveShortcut(binding: string, platform: KeyboardPlatform): string {
  const parsed = parseShortcut(binding);
  const modifiers = physicalModifiersOf(parsed, platform);
  return [...PHYSICAL_MODIFIERS.filter((modifier) => modifiers.has(modifier)), parsed.key].join(
    PLUS_KEY,
  );
}

// 按着它们打不出字符：不带修饰键的写法按打出来的字符认，这几个按着时就不算
const COMMAND_MODIFIERS: readonly PhysicalModifier[] = ['Meta', 'Ctrl', 'Alt'];

function isPressed(modifier: PhysicalModifier, press: KeyPress): boolean {
  return press.getModifierState(DOM_MODIFIER_NAMES[modifier]);
}

/** 这次按键有没有按着 ⌘、Ctrl、Alt：按着时打不出字，在文字框里也可能是快捷键。 */
export function hasCommandModifier(press: KeyPress): boolean {
  return COMMAND_MODIFIERS.some((modifier) => isPressed(modifier, press));
}

function matchesParsed(
  shortcut: ParsedShortcut,
  press: KeyPress,
  platform: KeyboardPlatform | undefined,
): boolean {
  // 不带修饰键的按打出来的字符认：`+` 本来就要按住 Shift 才打得出来
  if (shortcut.modifiers.size === 0) {
    return !hasCommandModifier(press) && press.key === shortcut.key;
  }
  const modifiers = physicalModifiersOf(shortcut, platform);
  const isSameModifiers = PHYSICAL_MODIFIERS.every(
    (modifier) => modifiers.has(modifier) === isPressed(modifier, press),
  );
  return isSameModifiers && physicalKeyOf(press.code) === shortcut.key;
}

const SPACE_CHARACTER = ' ';
// 单独按下时 `key` 就是这些名字：还没按完，不是一个快捷键
const MODIFIER_KEY_NAMES: ReadonlySet<string> = new Set([
  ...Object.values(DOM_MODIFIER_NAMES),
  'CapsLock',
  'Fn',
]);

/**
 * 一次按键写成快捷键的写法（录键用），跟 {@link matchesShortcut} 认的是同一次按键：按着 ⌘、Ctrl、Alt 时按物理键位写，
 * 修饰键写实际按着的、不写 `Mod`；没按着时能打出字的写那个字（`?`、`+`），别的写键名（`F5`、`Shift+Enter`）。
 * 只按了修饰键、不认识的键是 `undefined`。
 */
export function shortcutOf(press: KeyPress): string | undefined {
  if (MODIFIER_KEY_NAMES.has(press.key)) {
    return undefined;
  }
  const isTypedCharacter = press.key.length === 1 && press.key !== SPACE_CHARACTER;
  if (isTypedCharacter && !hasCommandModifier(press)) {
    return press.key;
  }
  const key = physicalKeyOf(press.code);
  if (key === undefined) {
    return undefined;
  }
  const held = PHYSICAL_MODIFIERS.filter((modifier) => isPressed(modifier, press));
  // 一个修饰键都没按着时只按 `key` 认：死键、输入法占着的键 `key` 不是键名，写出来也对不上
  const isRecognizable = held.length > 0 || press.key === key;
  return isRecognizable ? [...held, key].join(PLUS_KEY) : undefined;
}

/**
 * 这次按键是不是这个快捷键。带修饰键的按物理键位认，修饰键要一个不差，`Mod` 按 `platform` 认；不带的按打出来的字符认。
 * 写法里没有 `Mod` 时（方向键、回车这些控件自己的键）在哪个系统上都一样，可以不给 `platform`。
 * @throws 写法不对时；写了 `Mod` 又没给 `platform` 时
 */
export function matchesShortcut(
  binding: string,
  press: KeyPress,
  platform?: KeyboardPlatform,
): boolean {
  return matchesParsed(parseShortcut(binding), press, platform);
}

// 光标在文字框里时归文字框的键：全选、拷贝、粘贴、剪切、撤销、重做、删到行首或删一个词、按词或到头移动光标和选择
const TEXT_EDITING_BINDINGS: readonly string[] = [
  'Mod+A',
  'Mod+C',
  'Mod+V',
  'Mod+X',
  'Mod+Z',
  'Mod+Shift+Z',
  'Mod+Backspace',
  'Alt+Backspace',
  ...ARROW_KEYS.flatMap((arrow) => [
    `Mod+${arrow}`,
    `Mod+Shift+${arrow}`,
    `Alt+${arrow}`,
    `Alt+Shift+${arrow}`,
  ]),
];
const TEXT_EDITING_KEYS = TEXT_EDITING_BINDINGS.map(parseShortcut);

/** 这次按键是不是编辑文字的键：光标在文字框里时它归文字框，不算快捷键（需求 0045）。 */
export function isTextEditingKey(press: KeyPress, platform: KeyboardPlatform): boolean {
  return TEXT_EDITING_KEYS.some((shortcut) => matchesParsed(shortcut, press, platform));
}

/** 这个快捷键在这个系统上是不是编辑文字的键（⌘C、⌘V 这些）。 @throws 写法不对时 */
export function isTextEditingShortcut(binding: string, platform: KeyboardPlatform): boolean {
  const resolved = resolveShortcut(binding, platform);
  return TEXT_EDITING_BINDINGS.some((each) => resolveShortcut(each, platform) === resolved);
}

// Mac 菜单里修饰键的写法和先后：⌃⌥⇧⌘
const MAC_MODIFIER_GLYPHS: readonly (readonly [PhysicalModifier, string])[] = [
  ['Ctrl', '⌃'],
  ['Alt', '⌥'],
  ['Shift', '⇧'],
  ['Meta', '⌘'],
];
const OTHER_MODIFIER_ORDER: readonly PhysicalModifier[] = ['Ctrl', 'Alt', 'Shift', 'Meta'];
const ARROW_GLYPHS: Readonly<Record<string, string>> = {
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  Escape: 'Esc',
  ContextMenu: 'Menu',
};
const MAC_KEY_GLYPHS: Readonly<Record<string, string>> = {
  ...ARROW_GLYPHS,
  Enter: '↩',
  Backspace: '⌫',
  Delete: '⌦',
  Tab: '⇥',
};
const KEY_GLYPHS: Readonly<Record<KeyboardPlatform, Readonly<Record<string, string>>>> = {
  mac: MAC_KEY_GLYPHS,
  other: ARROW_GLYPHS,
};

/**
 * 一个快捷键显示用的字：Mac 上照菜单的写法（`⇧⌘.`、`⌃↩`），别的系统用加号连起来（`Ctrl+Shift+.`）。
 * @throws 写法不对时
 */
export function formatShortcut(binding: string, platform: KeyboardPlatform): string {
  const parsed = parseShortcut(binding);
  const modifiers = physicalModifiersOf(parsed, platform);
  // 字母一律写大写，跟菜单一样；Enter、F10 这些名字照写
  const writtenKey = parsed.key.length === 1 ? parsed.key.toUpperCase() : parsed.key;
  const key = KEY_GLYPHS[platform][parsed.key] ?? writtenKey;
  if (platform === 'mac') {
    const glyphs = MAC_MODIFIER_GLYPHS.filter(([modifier]) => modifiers.has(modifier));
    return [...glyphs.map(([, glyph]) => glyph), key].join('');
  }
  const names = OTHER_MODIFIER_ORDER.filter((modifier) => modifiers.has(modifier));
  return [...names, key].join(PLUS_KEY);
}

/** 一层里能接住的一条快捷键：生效的键，和接住时做什么。 */
export interface ShortcutBinding {
  readonly id: string;
  readonly keys: readonly string[];
  run(): void;
}

/**
 * 按键时焦点所在的一层（需求 0045）。`isBlocking` 的是弹层：它没声明的键不再往外层走，外层声明了的组合键截下、不做事。
 */
export interface ShortcutScope {
  readonly layer: ShortcutLayer;
  readonly isBlocking: boolean;
  readonly bindings: readonly ShortcutBinding[];
}

/** 按键当时的情况：哪个系统，光标在不在文字框里。 */
export interface KeyPressContext {
  readonly platform: KeyboardPlatform;
  readonly isEditing: boolean;
}

/**
 * 一次按键归谁：`run` 是这条快捷键接住了，要调它、不再往外传；`swallow` 是弹层后面的外层声明了它，截下不做事
 * （不交给浏览器和 Mac 客户端的默认菜单）；`pass` 是没人声明，照常交给视图和浏览器。
 */
export type KeyResolution =
  | { readonly kind: 'run'; readonly binding: ShortcutBinding }
  | { readonly kind: 'swallow' }
  | { readonly kind: 'pass' };

const PASS: KeyResolution = { kind: 'pass' };
const SWALLOW: KeyResolution = { kind: 'swallow' };

/** 光标在文字框里时，单键是打字、编辑文字的键归文字框，都不算快捷键。 */
function belongsToTextBox(press: KeyPress, context: KeyPressContext): boolean {
  if (!context.isEditing) {
    return false;
  }
  return !hasCommandModifier(press) || isTextEditingKey(press, context.platform);
}

/**
 * 一次按键归谁（需求 0045）：`scopes` 从里到外排（弹层、页签内容、焦点卡、全局），第一个声明了这个键的那一层接住；
 * 它前面有弹层时，组合键截下、单键照常交出去。
 */
export function resolveKeyPress(
  scopes: readonly ShortcutScope[],
  press: KeyPress,
  context: KeyPressContext,
): KeyResolution {
  if (belongsToTextBox(press, context)) {
    return PASS;
  }
  let isBehindPopup = false;
  for (const scope of scopes) {
    const binding = scope.bindings.find((each) =>
      each.keys.some((key) => matchesShortcut(key, press, context.platform)),
    );
    if (binding !== undefined && !isBehindPopup) {
      return { kind: 'run', binding };
    }
    if (binding !== undefined) {
      return hasCommandModifier(press) ? SWALLOW : PASS;
    }
    isBehindPopup ||= scope.isBlocking;
  }
  return PASS;
}
