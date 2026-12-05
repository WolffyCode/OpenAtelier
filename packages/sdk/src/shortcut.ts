// 快捷键的写法，和外壳占用了哪些键（需求 0025）。外壳、卡片、Mac 客户端主进程、浏览器页面都按这一份认键，
// 所以这个文件不依赖任何东西：主进程经子路径 `@openatelier/sdk/shortcut` 只拿它，不用把整个 sdk 拉进去。

/**
 * 一次按键。浏览器的 `KeyboardEvent`（React 的也是）直接就是；Electron 的 `Input` 包一层。
 * 修饰键用 DOM 标准的 `getModifierState` 问，名字照 DOM：`Meta`、`Control`、`Alt`、`Shift`。
 */
export interface KeyPress {
  readonly key: string;
  readonly code: string;
  getModifierState(modifier: string): boolean;
}

/**
 * 外壳占用的快捷键：外壳在卡片和文字框之前截下它们，卡片不能声明。键位照 iTerm2、Ghostty（⌘D 向右分屏、
 * ⇧⌘D 向下、⇧⌘↩ 放大当前分屏、⌘↩ 全屏、⌘] ⌘[ 切分屏、⌘T 新标签、⌘W 关），⌃⌘F 全屏照 macOS 和 openidea。
 * ⌘C、⌘V、⌘X、⌘Z、⌘A 这些编辑键不能放进来，打字时要好用。
 */
export const SHELL_SHORTCUTS = {
  newCardRight: ['Meta+D'],
  newCardBelow: ['Meta+Shift+D'],
  toggleMaximize: ['Meta+Shift+Enter'],
  toggleFullScreen: ['Meta+Enter', 'Meta+Ctrl+F'],
  nextCard: ['Meta+]'],
  previousCard: ['Meta+['],
  newTab: ['Meta+T'],
  closeTab: ['Meta+W'],
} as const satisfies Record<string, readonly string[]>;

/** 外壳占用的一个快捷键的名字。 */
export type ShellShortcut = keyof typeof SHELL_SHORTCUTS;

// 写法里修饰键按这个顺序排
const MODIFIERS = ['Meta', 'Ctrl', 'Alt', 'Shift'] as const;
type Modifier = (typeof MODIFIERS)[number];
// 写法里的修饰键在 DOM 的 getModifierState 里叫什么
const DOM_MODIFIER_NAMES: Readonly<Record<Modifier, string>> = {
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
const NAMED_KEYS: ReadonlySet<string> = new Set([
  'Enter',
  'Escape',
  'Tab',
  'Space',
  'Backspace',
  'Delete',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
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
    throw new Error(`快捷键 ${binding} 写得不对：${name} 不是修饰键（Meta、Ctrl、Alt、Shift）`);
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

/**
 * 把一个快捷键的写法规整成统一的样子：修饰键按 `Meta`、`Ctrl`、`Alt`、`Shift` 排，大小写统一，带修饰键时字母大写。
 * 两个写法规整完一样，就是同一个键。
 * @throws 写法不对时：修饰键不认识或写重了、缺了键、带修饰键时键不认识（组合键里的 + 要写成 `Shift+=`）
 */
export function normalizeShortcut(binding: string): string {
  const { modifiers, key } = parseShortcut(binding);
  return [...MODIFIERS.filter((modifier) => modifiers.has(modifier)), key].join('+');
}

// 按着它们打不出字符：不带修饰键的写法按打出来的字符认，这几个按着时就不算
const COMMAND_MODIFIERS: readonly Modifier[] = ['Meta', 'Ctrl', 'Alt'];

function isPressed(modifier: Modifier, press: KeyPress): boolean {
  return press.getModifierState(DOM_MODIFIER_NAMES[modifier]);
}

function matchesParsed(shortcut: ParsedShortcut, press: KeyPress): boolean {
  // 不带修饰键的按打出来的字符认：`+` 本来就要按住 Shift 才打得出来
  if (shortcut.modifiers.size === 0) {
    const hasCommandModifier = COMMAND_MODIFIERS.some((modifier) => isPressed(modifier, press));
    return !hasCommandModifier && press.key === shortcut.key;
  }
  const isSameModifiers = MODIFIERS.every(
    (modifier) => shortcut.modifiers.has(modifier) === isPressed(modifier, press),
  );
  return isSameModifiers && physicalKeyOf(press.code) === shortcut.key;
}

/**
 * 这次按键是不是这个快捷键。带 ⌘、Ctrl、Alt 的按物理键位认，修饰键要一个不差；不带的按打出来的字符认。
 * @throws 写法不对时
 */
export function matchesShortcut(binding: string, press: KeyPress): boolean {
  return matchesParsed(parseShortcut(binding), press);
}

function isShellShortcutName(name: string): name is ShellShortcut {
  return Object.hasOwn(SHELL_SHORTCUTS, name);
}

const PARSED_SHELL_SHORTCUTS = Object.keys(SHELL_SHORTCUTS)
  .filter(isShellShortcutName)
  .map((name) => ({
    name,
    parsed: SHELL_SHORTCUTS[name].map(parseShortcut),
    normalized: SHELL_SHORTCUTS[name].map(normalizeShortcut),
  }));

/** 这次按键是外壳占用的哪个快捷键；不是外壳的键时是 `undefined`。 */
export function shellShortcutOf(press: KeyPress): ShellShortcut | undefined {
  return PARSED_SHELL_SHORTCUTS.find((shortcut) =>
    shortcut.parsed.some((parsed) => matchesParsed(parsed, press)),
  )?.name;
}

/** 这个写法是不是外壳占用的键。 @throws 写法不对时 */
export function isShellShortcut(binding: string): boolean {
  const normalized = normalizeShortcut(binding);
  return PARSED_SHELL_SHORTCUTS.some((shortcut) => shortcut.normalized.includes(normalized));
}
