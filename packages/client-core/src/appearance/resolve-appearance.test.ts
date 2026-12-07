import { resolveConfig } from '@openatelier/config';
import {
  appearanceConfig,
  DARK_THEME_ID,
  LIGHT_THEME_ID,
  type AppearanceValues,
  type ThemeDefinition,
  type ThemeKind,
} from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { BUILT_IN_THEMES } from './built-in-themes.ts';
import { resolveAppearance, textSizesOf } from './resolve-appearance.ts';

const byId = new Map(BUILT_IN_THEMES.map((theme) => [theme.id, theme]));

function builtIn(id: string): ThemeDefinition {
  const theme = byId.get(id);
  if (theme === undefined) {
    throw new Error(`没有内置主题 ${id}`);
  }
  return theme;
}

function resolve(
  written: Partial<AppearanceValues>,
  options: { systemKind?: ThemeKind; kindOf?: (id: string) => ThemeKind | undefined } = {},
) {
  return resolveAppearance({
    values: resolveConfig(appearanceConfig, written),
    themeOf: (id) => byId.get(id),
    systemKind: options.systemKind ?? 'dark',
    kindOf: options.kindOf ?? (() => undefined),
  });
}

function rampAt(uiFontSize: number): number[] {
  const text = textSizesOf(resolveConfig(appearanceConfig, { uiFontSize }));
  return [text.xs, text.sm, text.base, text.lg, text.xl, text['2xl']];
}

describe('算外观（需求 0103）', () => {
  test('默认：深色，界面 16 时字阶 12 / 14 / 16 / 18 / 22 / 28，内容 14、标题 16、代码 14，行高 26 / 30', () => {
    const appearance = resolve({});
    expect(appearance.theme.id).toBe(DARK_THEME_ID);
    expect(appearance).toMatchObject({ kind: 'dark', isSystem: false, missingThemeId: null });
    expect(appearance.text).toEqual({
      xs: 12,
      sm: 14,
      base: 16,
      lg: 18,
      xl: 22,
      '2xl': 28,
      content: 14,
      'content-lg': 16,
      code: 14,
    });
    expect(appearance.rows).toEqual({ compact: 26, regular: 30 });
  });

  test('字阶按界面字号等比、四舍五入；13 时回到原来的样子；小字不小于 9', () => {
    expect(rampAt(13)).toEqual([10, 11, 13, 15, 18, 23]);
    expect(rampAt(10)).toEqual([9, 9, 10, 11, 14, 18]);
    expect(rampAt(21)).toEqual([16, 18, 21, 24, 29, 37]);
  });

  test('行高 = 界面字号 × 1.5 + 固定留白：13 时正好是原来的 22 / 26，21 时 34 / 38', () => {
    expect(resolve({ uiFontSize: 13 }).rows).toEqual({ compact: 22, regular: 26 });
    expect(resolve({ uiFontSize: 21 }).rows).toEqual({ compact: 34, regular: 38 });
  });

  test('内容、代码字号不跟界面字号缩放', () => {
    const appearance = resolve({ uiFontSize: 21, contentFontSize: 12, codeFontSize: 9 });
    expect(appearance.text).toMatchObject({ content: 12, 'content-lg': 14, code: 9 });
  });

  test('跟随系统：系统浅色用浅色，深色用深色', () => {
    expect(resolve({ theme: 'system' }, { systemKind: 'light' }).theme.id).toBe(LIGHT_THEME_ID);
    expect(resolve({ theme: 'system' }, { systemKind: 'dark' }).theme.id).toBe(DARK_THEME_ID);
    expect(resolve({ theme: 'system' }).isSystem).toBe(true);
    expect(resolve({ theme: 'system' }, { systemKind: 'light' }).systemKind).toBe('light');
  });

  test('配置里的主题没登记：用同一种明暗的内置主题，记下写的是哪个；不知道深浅就用深色', () => {
    const missing = 'alice.themes/paper';
    const light = resolve({ theme: missing }, { kindOf: () => 'light' });
    expect(light.theme.id).toBe(LIGHT_THEME_ID);
    expect(light.missingThemeId).toBe(missing);
    expect(resolve({ theme: missing }).theme.id).toBe(DARK_THEME_ID);
  });

  test('插件登记的主题照用', () => {
    const paper: ThemeDefinition = { ...builtIn(LIGHT_THEME_ID), id: 'alice.themes/paper' };
    const appearance = resolveAppearance({
      values: resolveConfig(appearanceConfig, { theme: paper.id }),
      themeOf: (id) => (id === paper.id ? paper : byId.get(id)),
      systemKind: 'dark',
      kindOf: () => undefined,
    });
    expect(appearance.theme).toBe(paper);
  });

  test('字体：没填用默认栈，填了后面接默认栈', () => {
    const appearance = resolve({ codeFont: 'JetBrains Mono' });
    expect(appearance.fonts.code).toBe(
      "'JetBrains Mono', Monaco, monospace, 'PingFang SC', 'Microsoft YaHei'",
    );
    expect(appearance.fonts.ui.startsWith('system-ui')).toBe(true);
  });

  test('内置主题没登记是外壳的错：直接报出来', () => {
    expect(() =>
      resolveAppearance({
        values: resolveConfig(appearanceConfig, {}),
        themeOf: () => undefined,
        systemKind: 'dark',
        kindOf: () => undefined,
      }),
    ).toThrow('内置主题');
  });
});
