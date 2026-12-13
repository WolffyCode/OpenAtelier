import { CARD_COLORS, type CardColor } from './card-type.ts';
import type { DisplayText } from '@openatelier/protocol';
import { assertTypeId } from './type-id.ts';

/** 主题的明暗：决定 `color-scheme`、跟随系统时归哪边、主题不在了回到哪一套（需求 0103）。 */
export const THEME_KINDS = ['light', 'dark'] as const;

/** 主题的明暗，见 {@link THEME_KINDS}。 */
export type ThemeKind = (typeof THEME_KINDS)[number];

// 名字按「用在哪」起，不按「是什么颜色」起；样式里写 var(--oa-<名字>)
const FIXED_COLOR_NAMES = [
  // 表面
  'chrome',
  'canvas',
  'island',
  'card-border',
  'field',
  'field-border',
  'popover',
  'menu',
  'menu-border',
  'scrim',
  'code-surface',
  // 线
  'border',
  'border-strong',
  'outline',
  'guide',
  // 文字和图标
  'fg',
  'fg-muted',
  'fg-xmuted',
  'icon',
  'link',
  'on-accent',
  // 交互状态
  'hover',
  'hover-strong',
  'selected',
  'selected-focus',
  'current-item',
  'checked',
  'checked-hover',
  'focus-line',
  'ring',
  'drop',
  'match',
  'select',
  'on-select',
  'project',
  // 叠加：深色是白色叠上去，浅色是正文色叠上去
  'wash-1',
  'wash-2',
  'wash-3',
  'wash-4',
  'shade',
  // 强调和状态
  'accent',
  'accent-bright',
  'danger',
  'danger-strong',
  'danger-soft',
  'danger-soft-fg',
  'warning',
  'warning-soft',
  'warning-soft-fg',
  'success',
  'info-soft',
  // 文件类型
  'file-blue',
  'file-yellow',
  'file-purple',
  'file-gray',
  'file-green',
  'file-red',
  'on-file',
  // 彩色方块（画布名前、设置页签、空白页签宫格）：方块是固定色，压在上面的图标和高光、暗的那一端跟页面明暗无关
  'on-tile',
  'tile-shadow',
  'tile-neutral',
  // 代码
  'syntax-string',
  'syntax-keyword',
] as const;

/**
 * 主题可以不给的颜色令牌：不给的用同一种明暗的内置主题那一份（需求 0143）。0103 以后加的令牌都加在这里，
 * 先写好的主题不会因为多了令牌就登记不上；给了的照常查写法。
 */
export const OPTIONAL_THEME_COLOR_NAMES = [
  // 提示、有新东西的蓝色小标记（未读点这类），跟 info-soft 配对，像 danger、warning 那样成对
  'info',
  // 甲图标（需求 0272）：简化版的次要色和亮色（平时用 icon）；完整版的银色线、珠子；带数字的框的卡身、标题条、数字、小地图；
  // 外壳按钮开着、亮着、叠着时的底
  'icon-dim',
  'icon-hi',
  'icon-line-top',
  'icon-line-bottom',
  'icon-bead-mid',
  'icon-bead-low',
  'icon-card-top',
  'icon-card-bottom',
  'icon-card-back-top',
  'icon-card-back-bottom',
  'icon-bar-top',
  'icon-bar-bottom',
  'icon-bar-violet-top',
  'icon-bar-violet-bottom',
  'icon-bar-amber-top',
  'icon-bar-amber-bottom',
  'icon-frame-text',
  'icon-frame-warm-text',
  'icon-map-top',
  'icon-map-bottom',
  'icon-view-top',
  'icon-view-bottom',
  'icon-view-on-top',
  'icon-view-on-bottom',
  'icon-map-card-1',
  'icon-map-card-2',
  'icon-map-card-3',
  'icon-on-top',
  'icon-on-bottom',
  'icon-lit',
  'icon-warm',
  // 「界面插件」页卡片上图标的底板（需求 0271）：按插件的第一个市场分类上色，系统插件一种钢灰；名字是 `plate-<分类>`
  'plate-chat',
  'plate-files',
  'plate-lang',
  'plate-dev',
  'plate-tools',
  'plate-cards',
  'plate-theme',
  'plate-system',
] as const;

/** 可以不给的颜色令牌名，见 {@link OPTIONAL_THEME_COLOR_NAMES}。 */
type OptionalThemeColorName = (typeof OPTIONAL_THEME_COLOR_NAMES)[number];

/** 一种卡片类型的颜色令牌名。 */
type CardColorName = `card-${CardColor}`;

/**
 * 颜色令牌的名字，唯一来源：样式里写 `var(--oa-<名字>)`，页面上总有这些变量。主题要给全，
 * {@link OPTIONAL_THEME_COLOR_NAMES} 里的除外。
 */
export const THEME_COLOR_NAMES: readonly (
  (typeof FIXED_COLOR_NAMES)[number] | CardColorName | OptionalThemeColorName
)[] = [
  ...FIXED_COLOR_NAMES,
  ...CARD_COLORS.map((color): CardColorName => `card-${color}`),
  ...OPTIONAL_THEME_COLOR_NAMES,
];

/** 颜色令牌的名字，见 {@link THEME_COLOR_NAMES}。 */
export type ThemeColorName = (typeof THEME_COLOR_NAMES)[number];

/** 整套颜色：每个令牌都有值。贴到页面上的就是这一份（`ResolvedAppearance.colors`）。 */
export type ThemeColors = Readonly<Record<ThemeColorName, string>>;

/** 一套主题给的颜色：{@link OPTIONAL_THEME_COLOR_NAMES} 里的可以不给，其余都要给。 */
export type ThemeColorsInput = Readonly<
  Record<Exclude<ThemeColorName, OptionalThemeColorName>, string> &
    Partial<Record<OptionalThemeColorName, string>>
>;

/** 阴影令牌的名字：弹层、菜单用 `shadow-pop`，浮起的标签、吸顶行用 `shadow-float`。 */
export const THEME_SHADOW_NAMES = ['shadow-pop', 'shadow-float'] as const;

/** 一套主题的阴影。 */
export type ThemeShadows = Readonly<Record<(typeof THEME_SHADOW_NAMES)[number], string>>;

/** 一套主题：每套只有一种明暗；字体、字号不在主题里，换主题不动用户的字号。 */
export interface ThemeDefinition {
  /** `<插件 id>/<名字>`，不带显示名：名字改了配置文件里存的 id 不用动。 */
  readonly id: string;
  /** 设置里显示的名字。 */
  readonly title: DisplayText;
  readonly kind: ThemeKind;
  readonly colors: ThemeColorsInput;
  readonly shadows: ThemeShadows;
}

// 只认这几种写法：主题是数据，不许借着颜色值往页面里塞别的样式
const COLOR_FUNCTION = /^(?:rgba?|hsla?|color-mix)\([^;{}<>\\]*\)$/;
const HEX_COLOR = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const TRANSPARENT = 'transparent';
const SHADOW_LIST = /^[\w\s.,()#%-]+$/;
const FORBIDDEN_FUNCTION = /(?:url|image|var|expression)\(/i;

function isColorValue(value: string): boolean {
  if (FORBIDDEN_FUNCTION.test(value)) {
    return false;
  }
  return value === TRANSPARENT || HEX_COLOR.test(value) || COLOR_FUNCTION.test(value);
}

function isShadowValue(value: string): boolean {
  return !FORBIDDEN_FUNCTION.test(value) && SHADOW_LIST.test(value);
}

/** 一组令牌：清单里的都要有（`optional` 里的可以没有），不许有清单外的，每个值要过 `isValid`。 */
function assertTokens(
  tokens: Readonly<Record<string, string>>,
  names: readonly string[],
  check: {
    readonly usage: string;
    readonly optional: readonly string[];
    readonly isValid: (value: string) => boolean;
  },
): void {
  const missing = names.filter(
    (name) => !check.optional.includes(name) && !Object.hasOwn(tokens, name),
  );
  if (missing.length > 0) {
    throw new Error(`${check.usage}少了：${missing.join('、')}`);
  }
  const unknown = Object.keys(tokens).filter((name) => !names.includes(name));
  if (unknown.length > 0) {
    throw new Error(`${check.usage}里有不认识的：${unknown.join('、')}`);
  }
  const wrong = Object.entries(tokens).find(([, value]) => !check.isValid(value));
  if (wrong !== undefined) {
    throw new Error(`${check.usage}的 ${wrong[0]} 写的是「${wrong[1]}」，不是能用的写法`);
  }
}

/**
 * 定义一套主题（需求 0103）。插件不一定用 TypeScript 写，类型挡不住的这里再查一遍。
 * @throws id 写法不对、明暗不是 light 或 dark、缺了（可以不给的除外）或多了令牌、值不是颜色（阴影）写法时
 */
export function defineTheme(theme: ThemeDefinition): ThemeDefinition {
  assertTypeId(theme.id, '主题');
  const isKnownKind: boolean = THEME_KINDS.some((kind) => kind === theme.kind);
  if (!isKnownKind) {
    throw new Error(`主题 ${theme.id} 的 kind 要是 ${THEME_KINDS.join(' 或 ')}`);
  }
  assertTokens(theme.colors, THEME_COLOR_NAMES, {
    usage: `主题 ${theme.id} 的颜色`,
    optional: OPTIONAL_THEME_COLOR_NAMES,
    isValid: isColorValue,
  });
  assertTokens(theme.shadows, THEME_SHADOW_NAMES, {
    usage: `主题 ${theme.id} 的阴影`,
    optional: [],
    isValid: isShadowValue,
  });
  return theme;
}

/** 主题登记表 `ctx.themes`：内置的两套由外壳登记，插件也往这里登记。 */
export interface ThemeRegistry {
  /**
   * 登记一套主题；返回撤掉登记的函数。登记跟着插件走，插件卸掉时自动撤掉。
   * @throws 同一个主题 id 已经登记过时
   */
  register(theme: ThemeDefinition): () => Promise<void>;
  /** 登记了的主题，按 id 排；没变时返回同一个数组。 */
  list(): readonly ThemeDefinition[];
  /** 按 id 找；没登记时是 `undefined`。 */
  get(id: string): ThemeDefinition | undefined;
  /** 登记表变了就调 `listener`；返回取消的函数。 */
  subscribe(listener: () => void): () => void;
}
