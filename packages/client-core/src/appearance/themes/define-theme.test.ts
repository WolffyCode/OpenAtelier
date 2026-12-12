import {
  CARD_COLORS,
  defineTheme,
  OPTIONAL_THEME_COLOR_NAMES,
  THEME_COLOR_NAMES,
  type ThemeColorsInput,
} from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { darkTheme } from './dark.ts';

describe('defineTheme（需求 0103）', () => {
  test('写全了、写对了：原样交回', () => {
    expect(defineTheme(darkTheme)).toBe(darkTheme);
  });

  test('颜色认这几种写法：十六进制、rgb()、rgba()、hsl()、color-mix()、transparent', () => {
    const values = [
      '#fff',
      '#fafafa',
      '#0969da80',
      'rgb(255 255 255 / 8%)',
      'rgba(53, 116, 240, 0.32)',
      'hsl(210 18% 87%)',
      'color-mix(in srgb, #3574f0 22%, transparent)',
      'transparent',
    ];
    for (const value of values) {
      expect(() =>
        defineTheme({ ...darkTheme, colors: { ...darkTheme.colors, fg: value } }),
      ).not.toThrow();
    }
  });

  test('id 写法不对、明暗写错：当场报错', () => {
    expect(() => defineTheme({ ...darkTheme, id: 'night' })).toThrow('主题');
    // @ts-expect-error 故意写一个没有的明暗：插件不一定用 TypeScript 写
    expect(() => defineTheme({ ...darkTheme, kind: 'dim' })).toThrow('kind');
  });

  test('少一个颜色、多一个不认识的：说出是哪一个', () => {
    const { fg: _fg, ...withoutFg } = darkTheme.colors;
    // @ts-expect-error 故意少一个令牌
    expect(() => defineTheme({ ...darkTheme, colors: withoutFg })).toThrow('少了：fg');
    const withExtra = { ...darkTheme.colors, sparkle: '#000000' };
    expect(() => defineTheme({ ...darkTheme, colors: withExtra })).toThrow('不认识的：sparkle');
  });

  test('可以不给的令牌（提示色、甲图标的 icon-*）不给照样过；给了照常查写法（需求 0143、0272）', () => {
    const older: ThemeColorsInput = { ...darkTheme.colors };
    for (const name of OPTIONAL_THEME_COLOR_NAMES) {
      Reflect.deleteProperty(older, name);
    }
    expect(OPTIONAL_THEME_COLOR_NAMES.filter((name) => Object.hasOwn(older, name))).toEqual([]);
    expect(() => defineTheme({ ...darkTheme, colors: older })).not.toThrow();
    const wrongInfo = { ...darkTheme, colors: { ...darkTheme.colors, info: 'url(x)' } };
    expect(() => defineTheme(wrongInfo)).toThrow('info');
  });

  test('值不是颜色写法：url()、var()、带分号和花括号的、关键字都拒', () => {
    const bad = [
      'url(evil.png)',
      'var(--oa-fg)',
      'red; background: url(x)',
      '#fff}',
      'red',
      '#12345',
    ];
    for (const value of bad) {
      expect(() =>
        defineTheme({ ...darkTheme, colors: { ...darkTheme.colors, fg: value } }),
      ).toThrow('不是能用的写法');
    }
  });

  test('阴影：名字要齐，值只许阴影写法', () => {
    const shadows = { ...darkTheme.shadows, 'shadow-pop': 'url(x)' };
    expect(() => defineTheme({ ...darkTheme, shadows })).toThrow('阴影的 shadow-pop');
    const { 'shadow-float': _float, ...onlyPop } = darkTheme.shadows;
    // @ts-expect-error 故意少一个阴影
    expect(() => defineTheme({ ...darkTheme, shadows: onlyPop })).toThrow('少了：shadow-float');
  });

  test('卡片类型的颜色由 CARD_COLORS 生成：每一种都在令牌里', () => {
    for (const color of CARD_COLORS) {
      expect(THEME_COLOR_NAMES).toContain(`card-${color}`);
    }
  });
});
