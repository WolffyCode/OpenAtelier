import {
  AppearanceRuntimeService,
  createClientRoot,
  ThemeRegistryService,
  type ColorSchemeSource,
} from '@openatelier/client-core';
import {
  DARK_THEME_ID,
  defineTheme,
  LIGHT_THEME_ID,
  THEME_COLOR_NAMES,
  type AppearanceService,
  type ConfigStore,
  type DisplayText,
  type ThemeColorName,
  type ThemeColors,
  type ThemeDefinition,
  type ThemeKind,
  type ThemeRegistry,
} from '@openatelier/sdk';

// 测试主题的每个令牌颜色都不一样，按颜色就认得出画的是哪一项、哪一套：#<明暗><第几项><这套的记号>
const KIND_MARK: Readonly<Record<ThemeKind, string>> = { light: 'ee', dark: '11' };
const HEX = 16;
const BYTE_DIGITS = 2;
const BYTE_VALUES = 256;
const HASH_MULTIPLIER = 31;
const NO_SHADOW = 'none';

function byteHex(value: number): string {
  return (value % BYTE_VALUES).toString(HEX).padStart(BYTE_DIGITS, '0');
}

function markOf(id: string): string {
  let hash = 0;
  for (const character of id) {
    hash = (hash * HASH_MULTIPLIER + (character.codePointAt(0) ?? 0)) % BYTE_VALUES;
  }
  return byteHex(hash);
}

function hasEveryColor(colors: Partial<ThemeColors>): colors is ThemeColors {
  return THEME_COLOR_NAMES.every((name) => colors[name] !== undefined);
}

/**
 * 一套测试用的主题（需求 0104）：过 `defineTheme`，每个颜色令牌的值都不一样，id 不同的两套也不一样。
 * 只给测试用：不是哪套真主题的颜色，要的是认得出。
 */
export function createTestTheme(
  id: string,
  kind: ThemeKind,
  title: DisplayText = id,
): ThemeDefinition {
  const mark = markOf(id);
  const colors: Partial<Record<ThemeColorName, string>> = {};
  THEME_COLOR_NAMES.forEach((name, index) => {
    colors[name] = `#${KIND_MARK[kind]}${byteHex(index)}${mark}`;
  });
  if (!hasEveryColor(colors)) {
    throw new Error('测试主题少了颜色令牌');
  }
  const shadows = { 'shadow-pop': NO_SHADOW, 'shadow-float': NO_SHADOW };
  return defineTheme({ id, title, kind, colors, shadows });
}

/** {@link createTestAppearance} 要的东西。 */
export interface TestAppearanceOptions {
  readonly config: ConfigStore;
  /** 系统一开始是深是浅；默认深色。 */
  readonly systemKind?: ThemeKind;
  /** 登记哪几套；默认是 id 跟内置两套一样的测试主题（浅色、深色）。 */
  readonly themes?: readonly ThemeDefinition[];
}

/** {@link createTestAppearance} 建好的服务，放进 `TestServices`；`setSystemKind` 跟系统切了深浅一样。 */
export interface TestAppearance {
  readonly themes: ThemeRegistry;
  readonly appearance: AppearanceService;
  readonly setSystemKind: (kind: ThemeKind) => void;
}

/** 内置两套的测试替身：id、明暗跟真的一样，名字照字典写。 */
export const TEST_BUILT_IN_THEMES: readonly ThemeDefinition[] = [
  createTestTheme(LIGHT_THEME_ID, 'light', { 'zh-CN': '浅色', en: 'Light' }),
  createTestTheme(DARK_THEME_ID, 'dark', { 'zh-CN': '深色', en: 'Dark' }),
];

/**
 * 建一份真的主题登记表 `ctx.themes` 和外观服务 `ctx.appearance`（需求 0104），读的是给的配置；系统深浅由测试换。
 * 登记表在自己的根上下文里：测试里登记、撤掉主题用返回的 `themes.register` 和它返回的函数。
 */
export function createTestAppearance(options: TestAppearanceOptions): TestAppearance {
  let systemKind = options.systemKind ?? 'dark';
  const listeners = new Set<() => void>();
  const colorScheme: ColorSchemeSource = {
    current: () => systemKind,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const root = createClientRoot();
  const themes = new ThemeRegistryService(root);
  (options.themes ?? TEST_BUILT_IN_THEMES).forEach((theme) => themes.register(theme));
  const appearance = new AppearanceRuntimeService(root, {
    config: options.config,
    themes,
    colorScheme,
  });
  return {
    themes,
    appearance,
    setSystemKind: (kind) => {
      systemKind = kind;
      listeners.forEach((listener) => listener());
    },
  };
}
