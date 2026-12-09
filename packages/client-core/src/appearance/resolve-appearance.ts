import {
  DARK_THEME_ID,
  DEFAULT_CODE_FONT_STACK,
  DEFAULT_UI_FONT_STACK,
  fontStackOf,
  LIGHT_THEME_ID,
  SYSTEM_THEME,
  THEME_COLOR_NAMES,
  type AppearanceValues,
  type ResolvedAppearance,
  type TextSizeName,
  type ThemeColorName,
  type ThemeColors,
  type ThemeDefinition,
  type ThemeKind,
} from '@openatelier/sdk';

// 界面字号是 16 时的字阶，别的字号按比例：16 时小字拉开两档才分得清，大标题不翻倍；13 时正好是原来的样子。
// 默认的 14（需求 0154）按它算出 11 / 12 / 14 / 16 / 19 / 25；基准不跟着改成 14，存过 16 的人看到的还是原来那套
const REFERENCE_UI_SIZE = 16;
const RAMP_AT_REFERENCE = { xs: 12, sm: 14, base: 16, lg: 18, xl: 22, '2xl': 28 } as const;
// 小字再小就看不清了
const SMALLEST_TEXT = 9;
// 内容里的标题（Markdown 一、二级）是内容字号的 8/7
const CONTENT_HEADING_NUMERATOR = 8;
const CONTENT_HEADING_DENOMINATOR = 7;
// 行高 = 一行字的高度 + 固定的上下留白：字号变大时留白不跟着胀
const TEXT_LINE_HEIGHT = 1.5;
const ROW_PADDING = { compact: 2, regular: 6 } as const;
/** 算外观要的东西。 */
export interface AppearanceInput {
  /** 外观配置的值（已经按项校验过、补了默认值）。 */
  readonly values: AppearanceValues;
  /** 按 id 找登记了的主题。 */
  readonly themeOf: (id: string) => ThemeDefinition | undefined;
  /** 系统现在是深是浅。 */
  readonly systemKind: ThemeKind;
  /** 没登记的主题以前见过时是深是浅：回到同一种明暗的内置主题；不知道就用深色。 */
  readonly kindOf: (id: string) => ThemeKind | undefined;
}

/** 字号令牌的值（像素）：前六档按界面字号等比、四舍五入，小字不小于 9；内容、代码字号是绝对值。 */
export function textSizesOf(values: AppearanceValues): Readonly<Record<TextSizeName, number>> {
  const scaled = (atReference: number): number =>
    Math.round((values.uiFontSize * atReference) / REFERENCE_UI_SIZE);
  const content = values.contentFontSize;
  return {
    xs: Math.max(SMALLEST_TEXT, scaled(RAMP_AT_REFERENCE.xs)),
    sm: Math.max(SMALLEST_TEXT, scaled(RAMP_AT_REFERENCE.sm)),
    base: scaled(RAMP_AT_REFERENCE.base),
    lg: scaled(RAMP_AT_REFERENCE.lg),
    xl: scaled(RAMP_AT_REFERENCE.xl),
    '2xl': scaled(RAMP_AT_REFERENCE['2xl']),
    content,
    'content-lg': Math.round((content * CONTENT_HEADING_NUMERATOR) / CONTENT_HEADING_DENOMINATOR),
    code: values.codeFontSize,
  };
}

const BUILT_IN_OF_KIND: Readonly<Record<ThemeKind, string>> = {
  light: LIGHT_THEME_ID,
  dark: DARK_THEME_ID,
};

/** 这种明暗的内置主题。 */
function builtInThemeOf(kind: ThemeKind, themeOf: AppearanceInput['themeOf']): ThemeDefinition {
  const id = BUILT_IN_OF_KIND[kind];
  const theme = themeOf(id);
  if (theme === undefined) {
    throw new Error(`内置主题 ${id} 没登记：外壳启动时就该登记好`);
  }
  return theme;
}

/** 用哪套主题：跟随系统按系统深浅取内置的；配置里的没登记，回到同一种明暗的内置主题。 */
function themeIn(input: AppearanceInput): {
  theme: ThemeDefinition;
  missingThemeId: string | null;
} {
  const { values, themeOf } = input;
  const wantedId =
    values.theme === SYSTEM_THEME ? BUILT_IN_OF_KIND[input.systemKind] : values.theme;
  const wanted = themeOf(wantedId);
  if (wanted !== undefined) {
    return { theme: wanted, missingThemeId: null };
  }
  const fallback = builtInThemeOf(input.kindOf(wantedId) ?? 'dark', themeOf);
  return { theme: fallback, missingThemeId: wantedId };
}

function hasEveryColor(colors: Partial<ThemeColors>): colors is ThemeColors {
  return THEME_COLOR_NAMES.every((name) => colors[name] !== undefined);
}

/**
 * 贴到页面上的整套颜色（需求 0143）：主题没给的（只有可以不给的令牌会没给）取同一种明暗的内置主题那一份，
 * 样式里写的 `var(--oa-…)` 就总有值。
 * @throws 内置主题自己没给全时（外壳的错）
 */
function colorsOf(theme: ThemeDefinition, themeOf: AppearanceInput['themeOf']): ThemeColors {
  const builtIn = builtInThemeOf(theme.kind, themeOf);
  const colors: Partial<Record<ThemeColorName, string>> = {};
  for (const name of THEME_COLOR_NAMES) {
    const value = theme.colors[name] ?? builtIn.colors[name];
    if (value !== undefined) {
      colors[name] = value;
    }
  }
  if (!hasEveryColor(colors)) {
    throw new Error(`内置主题 ${builtIn.id} 没给全颜色令牌`);
  }
  return colors;
}

/**
 * 从配置、登记的主题、系统深浅算出外观（需求 0103）。只看输入，不看上一次的结果，所以怎么重复算都一样。
 * @throws 内置主题没登记时（外壳的错，不是用户的）
 */
export function resolveAppearance(input: AppearanceInput): ResolvedAppearance {
  const { values } = input;
  const { theme, missingThemeId } = themeIn(input);
  const lineHeight = Math.round(values.uiFontSize * TEXT_LINE_HEIGHT);
  return {
    theme,
    colors: colorsOf(theme, input.themeOf),
    kind: theme.kind,
    isSystem: values.theme === SYSTEM_THEME,
    systemKind: input.systemKind,
    missingThemeId,
    fonts: {
      ui: fontStackOf(values.uiFont, DEFAULT_UI_FONT_STACK),
      code: fontStackOf(values.codeFont, DEFAULT_CODE_FONT_STACK),
    },
    text: textSizesOf(values),
    rows: {
      compact: lineHeight + ROW_PADDING.compact,
      regular: lineHeight + ROW_PADDING.regular,
    },
  };
}
