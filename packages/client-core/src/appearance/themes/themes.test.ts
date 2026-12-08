import { THEME_COLOR_NAMES, type ThemeColorName, type ThemeDefinition } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { darkTheme } from './dark.ts';
import { lightTheme } from './light.ts';

// WCAG 2 的相对亮度和对比度；半透明的颜色先叠到卡片底色上再算
const SRGB_THRESHOLD = 0.039_28;
const SRGB_DIVISOR = 12.92;
const GAMMA_OFFSET = 0.055;
const GAMMA_DIVISOR = 1.055;
const GAMMA = 2.4;
const LUMINANCE_WEIGHTS = [0.2126, 0.7152, 0.0722] as const;
const CONTRAST_OFFSET = 0.05;
const CHANNEL_MAX = 255;
const HEX_RADIX = 16;
const SHORT_HEX_DIGITS = 3;
const PERCENT = 100;

type Rgb = readonly [number, number, number];

// 取 #rgb、#rrggbb 的三个通道
function hexChannels(color: string): Rgb {
  const digits = color.slice(1);
  const hex = digits.length === SHORT_HEX_DIGITS ? digits.replace(/./g, '$&$&') : digits;
  const channels = [0, 2, 4].map((at) => Number.parseInt(hex.slice(at, at + 2), HEX_RADIX));
  return [channels[0] ?? 0, channels[1] ?? 0, channels[2] ?? 0];
}

// rgb()、rgba() 叠到 under 上：半透明的要先叠到底色上才能算
function functionChannels(color: string, under: Rgb): Rgb {
  const numbers = (color.match(/[\d.]+%?/g) ?? []).map((part) =>
    part.endsWith('%') ? Number.parseFloat(part) / PERCENT : Number.parseFloat(part),
  );
  const [red = 0, green = 0, blue = 0, alpha = 1] = numbers;
  const mix = (value: number, base: number): number => value * alpha + base * (1 - alpha);
  return [mix(red, under[0]), mix(green, under[1]), mix(blue, under[2])];
}

function channelsOf(color: string, under: Rgb): Rgb {
  return color.startsWith('#') ? hexChannels(color) : functionChannels(color, under);
}

function luminance(rgb: Rgb): number {
  const linear = rgb.map((channel) => {
    const value = channel / CHANNEL_MAX;
    return value <= SRGB_THRESHOLD
      ? value / SRGB_DIVISOR
      : ((value + GAMMA_OFFSET) / GAMMA_DIVISOR) ** GAMMA;
  });
  return LUMINANCE_WEIGHTS.reduce((sum, weight, index) => sum + weight * (linear[index] ?? 0), 0);
}

// 内置主题每个令牌都要给，可以不给的也给
function colorOf(theme: ThemeDefinition, name: ThemeColorName): string {
  const value = theme.colors[name];
  if (value === undefined) {
    throw new Error(`内置主题 ${theme.id} 没给 ${name}`);
  }
  return value;
}

function contrast(theme: ThemeDefinition, front: ThemeColorName, back: ThemeColorName): number {
  const island = channelsOf(theme.colors.island, [0, 0, 0]);
  const background = channelsOf(colorOf(theme, back), island);
  const foreground = channelsOf(colorOf(theme, front), background);
  const [lighter, darker] = [luminance(foreground), luminance(background)].toSorted(
    (a, b) => b - a,
  );
  return ((lighter ?? 0) + CONTRAST_OFFSET) / ((darker ?? 0) + CONTRAST_OFFSET);
}

const TEXT = 4.5;
const LARGE = 3;
const COMMENT = 2.3;
type Pair = readonly [ThemeColorName, ThemeColorName, number];
const PAIRS: readonly Pair[] = [
  ['fg', 'island', TEXT],
  ['fg', 'chrome', TEXT],
  ['fg', 'menu', TEXT],
  ['fg', 'hover', TEXT],
  ['fg', 'selected-focus', TEXT],
  ['fg-muted', 'island', TEXT],
  ['fg-muted', 'chrome', TEXT],
  ['fg-xmuted', 'island', LARGE],
  ['icon', 'island', LARGE],
  ['accent-bright', 'island', TEXT],
  ['link', 'island', TEXT],
  ['danger', 'island', TEXT],
  ['on-accent', 'accent', TEXT],
  ['on-accent', 'danger-strong', TEXT],
  ['on-select', 'select', TEXT],
  ['danger-soft-fg', 'danger-soft', TEXT],
  ['warning-soft-fg', 'warning-soft', TEXT],
  ['ring', 'island', LARGE],
  ['focus-line', 'island', LARGE],
  ['code-fg', 'code-surface', TEXT],
  ['syntax-string', 'code-surface', LARGE],
  ['syntax-number', 'code-surface', LARGE],
  ['syntax-keyword', 'code-surface', LARGE],
  ['syntax-type', 'code-surface', LARGE],
  ['syntax-function', 'code-surface', LARGE],
  ['syntax-property', 'code-surface', LARGE],
  ['syntax-tag', 'code-surface', LARGE],
  ['syntax-comment', 'code-surface', COMMENT],
  ['diff-added-fg', 'diff-added', LARGE],
  ['diff-removed-fg', 'diff-removed', LARGE],
  ['on-tile', 'tile-neutral', LARGE],
  // 提示色的小标记压在列表行的各种底上（需求 0143）
  ['info', 'island', LARGE],
  ['info', 'hover', LARGE],
  ['info', 'current-item', LARGE],
  ['info', 'checked', LARGE],
  ['info', 'checked-hover', LARGE],
  ['info', 'hover-strong', LARGE],
  // 数据图的线和柱画在代码底的面板上，也可能直接在卡片底上（需求 0143）
  ...THEME_COLOR_NAMES.filter((name) => name.startsWith('chart-')).flatMap((name): Pair[] => [
    [name, 'code-surface', LARGE],
    [name, 'island', LARGE],
  ]),
  // 装饰光的三种颜色也拿来给大标题的字上渐变（需求 0149）
  ['glow-1', 'island', LARGE],
  ['glow-2', 'island', LARGE],
  ['glow-3', 'island', LARGE],
];
// 深色是维护者认可的原样，这两对差一点，不改色，单列下限
const DARK_EXCEPTIONS: ReadonlyMap<string, number> = new Map([
  ['fg-xmuted/island', 2.99],
  ['on-select/select', 4.25],
]);

describe('内置主题（需求 0103）', () => {
  test.each([lightTheme, darkTheme])('$id：每一对的对比度够', (theme) => {
    for (const [front, back, required] of PAIRS) {
      const floor =
        theme === darkTheme ? (DARK_EXCEPTIONS.get(`${front}/${back}`) ?? required) : required;
      expect(contrast(theme, front, back), `${front} 压在 ${back} 上`).toBeGreaterThanOrEqual(
        floor,
      );
    }
  });

  test('彩色方块上的图标、高光和暗端跟页面明暗无关：两套一样', () => {
    expect(lightTheme.colors['on-tile']).toBe(darkTheme.colors['on-tile']);
    expect(lightTheme.colors['tile-shadow']).toBe(darkTheme.colors['tile-shadow']);
  });

  test('深色就是原来 theme.css 里那一套：原来有的令牌值一个没改', () => {
    expect(darkTheme.colors).toMatchObject({
      chrome: '#21252b',
      island: '#282c34',
      canvas: '#1b1e23',
      'canvas-edge': '#2a2e36',
      'card-border': '#2f333b',
      field: '#21252b',
      popover: '#21252b',
      hover: '#323842',
      selected: '#323842',
      border: '#23252c',
      'current-item': '#3a404c',
      fg: '#fafafa',
      'fg-muted': '#a1a5a4',
      'fg-xmuted': '#717574',
      icon: '#b4b8c0',
      accent: '#20744a',
      'accent-bright': '#7ccba0',
      ring: '#3d9b6c',
      danger: '#f7796d',
      'danger-strong': '#b4413a',
      warning: '#db932e',
      success: '#6cb17b',
      project: '#3574f0',
      'border-strong': '#434645',
      outline: '#595b5b',
      'wash-2': 'rgb(255 255 255 / 7.5%)',
      'card-blue': '#2f7cf6',
      'card-brown': '#7a5240',
    });
  });

  test('明暗、显示名', () => {
    expect([lightTheme.kind, darkTheme.kind]).toEqual(['light', 'dark']);
    expect([lightTheme.title, darkTheme.title]).toEqual([
      { 'zh-CN': '浅色', en: 'Light' },
      { 'zh-CN': '深色', en: 'Dark' },
    ]);
  });
});
