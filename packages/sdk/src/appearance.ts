import type { ThemeColors, ThemeDefinition, ThemeKind } from './theme.ts';

/** 配置里 `theme` 写这个是跟随系统：系统浅色用 {@link LIGHT_THEME_ID}，深色用 {@link DARK_THEME_ID}。 */
export const SYSTEM_THEME = 'system';

/** 内置的浅色主题。 */
export const LIGHT_THEME_ID = 'openatelier.core/light';

/** 内置的深色主题，也是默认的主题。 */
export const DARK_THEME_ID = 'openatelier.core/dark';

/** 一种字号能设多大：最小、最大、默认，都是像素。 */
export interface FontSizeLimits {
  readonly min: number;
  readonly max: number;
  readonly fallback: number;
}

const UI_FONT_SIZE_MIN = 10;
const UI_FONT_SIZE_MAX = 21;
const UI_FONT_SIZE_DEFAULT = 14;
const CONTENT_FONT_SIZE_DEFAULT = 14;
const CODE_FONT_SIZE_MIN = 9;
const CODE_FONT_SIZE_MAX = 22;
const CODE_FONT_SIZE_DEFAULT = 12;

/**
 * 三种字号的范围和默认值（需求 0103）：界面字号带着整套字阶缩放，内容、代码字号是绝对值。
 * 默认界面 14、内容 14、代码 12，跟 Codex 的默认一样（需求 0154）。
 */
export const FONT_SIZE_LIMITS = {
  ui: { min: UI_FONT_SIZE_MIN, max: UI_FONT_SIZE_MAX, fallback: UI_FONT_SIZE_DEFAULT },
  content: { min: UI_FONT_SIZE_MIN, max: UI_FONT_SIZE_MAX, fallback: CONTENT_FONT_SIZE_DEFAULT },
  code: { min: CODE_FONT_SIZE_MIN, max: CODE_FONT_SIZE_MAX, fallback: CODE_FONT_SIZE_DEFAULT },
} as const satisfies Readonly<Record<string, FontSizeLimits>>;

/** 字体名最长几个字。 */
export const MAX_FONT_NAME_LENGTH = 200;

/** 界面字体的默认栈：系统界面字体，中文落到苹方、微软雅黑。 */
export const DEFAULT_UI_FONT_STACK =
  "system-ui, -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

/**
 * 代码字体的默认栈：Mac 上用 Monaco，别的系统由 monospace 落到系统默认的等宽字体，中文落到系统中文字体。
 * Monaco 是苹果专有字体、不能随应用带（需求 0103）。monospace 要写在中文字体前面：反过来的话，Windows 上找不到
 * Monaco 就会整段用微软雅黑画，英文成了比例字体
 */
export const DEFAULT_CODE_FONT_STACK = "Monaco, monospace, 'PingFang SC', 'Microsoft YaHei'";

// 能跳出 CSS 值的字符：字体名是用户敲的
const UNSAFE_FONT_CHARACTERS = /[<>{}();]/g;
const LINE_BREAKS = /[\r\n]/g;
const GENERIC_FAMILIES: ReadonlySet<string> = new Set([
  'serif',
  'sans-serif',
  'monospace',
  'cursive',
  'fantasy',
  'system-ui',
  'ui-monospace',
  'ui-sans-serif',
  'ui-serif',
  '-apple-system',
  'blinkmacsystemfont',
]);
const PLAIN_FAMILY_NAME = /^[A-Za-z_-][\w-]*$/;
const QUOTE = /^['"]/;
const SINGLE_QUOTES = /'/g;

/** 字体名清洗：去掉能跳出 CSS 值的字符，换行换成空格，最长 {@link MAX_FONT_NAME_LENGTH} 字。 */
export function cleanFontName(raw: string): string {
  return raw
    .replace(UNSAFE_FONT_CHARACTERS, '')
    .replace(LINE_BREAKS, ' ')
    .trim()
    .slice(0, MAX_FONT_NAME_LENGTH);
}

function quoteFamily(part: string): string {
  const name = part.trim();
  const isAsWritten = name === '' || QUOTE.test(name) || GENERIC_FAMILIES.has(name.toLowerCase());
  if (isAsWritten || PLAIN_FAMILY_NAME.test(name)) {
    return name;
  }
  return `'${name.replace(SINGLE_QUOTES, '')}'`;
}

/** 用户填的字体（几个用逗号隔开）后面接上默认栈当后备；没填就是默认栈。 */
export function fontStackOf(raw: string, defaultStack: string): string {
  const cleaned = cleanFontName(raw);
  if (cleaned === '') {
    return defaultStack;
  }
  const families = cleaned.split(',').map(quoteFamily).filter(Boolean);
  return `${families.join(', ')}, ${defaultStack}`;
}

/**
 * 字号令牌的名字：`--oa-text-<名字>`。前六档按界面字号等比，`content`、`content-lg` 跟内容字号，`code` 是代码字号。
 */
export const TEXT_SIZE_NAMES = [
  'xs',
  'sm',
  'base',
  'lg',
  'xl',
  '2xl',
  'content',
  'content-lg',
  'code',
] as const;

/** 字号令牌的名字，见 {@link TEXT_SIZE_NAMES}。 */
export type TextSizeName = (typeof TEXT_SIZE_NAMES)[number];

/** 算好的外观：用哪套主题、字族、每个字号和行高令牌的值（像素）。 */
export interface ResolvedAppearance {
  /** 正在用的主题。 */
  readonly theme: ThemeDefinition;
  /** 贴到页面上的整套颜色：主题给的，加上它没给的可以不给的令牌（取同一种明暗的内置主题那一份，需求 0143）。 */
  readonly colors: ThemeColors;
  readonly kind: ThemeKind;
  /** 配置里是不是「跟随系统」。 */
  readonly isSystem: boolean;
  /** 系统现在是深是浅；没选跟随系统时也有，设置页要写出「系统现在是深色」。 */
  readonly systemKind: ThemeKind;
  /** 配置里写的主题没登记（插件没装或卸了）时是写的那个 id，用的是同一种明暗的内置主题；没这回事是 `null`。 */
  readonly missingThemeId: string | null;
  readonly fonts: { readonly ui: string; readonly code: string };
  readonly text: Readonly<Record<TextSizeName, number>>;
  /** 列表的行高：`compact` 是目录树、菜单这类，`regular` 是 agent对话树、设置的行。 */
  readonly rows: { readonly compact: number; readonly regular: number };
}

/** 外观 `ctx.appearance`：现在的外观，配置、登记的主题、系统深浅变了就重算、通知。 */
export interface AppearanceService {
  /** 现在的外观；没变时返回同一个对象。 */
  current(): ResolvedAppearance;
  /** 外观变了就调 `listener`；返回取消的函数。 */
  watch(listener: () => void): () => void;
}
