import { DARK_THEME_ID, defineTheme, type ThemeColors } from '@openatelier/sdk';
import { CARD_TYPE_COLORS } from './card-type-colors.ts';
import { ICON_COLORS } from './icon-colors.ts';
import { PLATE_COLORS } from './plate-colors.ts';

/**
 * 深色（需求 0103）：就是原来 theme.css 里那一套，值一个没改。
 *
 * 外框、卡片、弹层这些表面色和代码颜色取自 One Dark Pro 的 Flat 变体（MIT，Copyright (c) 2013-2022 Binaryify），
 * 经维护者在 openidea 里用的主题插件 ffgenius.one-dark-pro-theme 0.0.3（需求 0009）；只借取值，不复制代码和文件。
 * 外框左上角那片项目色的晕照 openidea（Apache-2.0）的 Workbench.module.css 的 .framed（提交 272a1834）。
 */
export const darkTheme = defineTheme({
  id: DARK_THEME_ID,
  title: { 'zh-CN': '深色', en: 'Dark' },
  kind: 'dark',
  colors: {
    chrome: '#21252b',
    canvas: '#1b1e23',
    island: '#282c34',
    'card-border': '#2f333b',
    field: '#21252b',
    'field-border': 'transparent',
    popover: '#21252b',
    menu: '#2b3039',
    'menu-border': '#3a3f4a',
    scrim: 'rgba(0, 0, 0, 0.45)',
    'code-surface': '#1e2227',
    border: '#23252c',
    'border-strong': '#434645',
    outline: '#595b5b',
    guide: 'rgb(255 255 255 / 8%)',
    fg: '#fafafa',
    'fg-muted': '#a1a5a4',
    'fg-xmuted': '#717574',
    // 甲图标简化版平时的颜色（需求 0272，图标规范第 4 节）；次要的是 icon-dim，悬停、选中是 icon-hi
    icon: '#a2aab6',
    'icon-dim': '#7f8794',
    'icon-hi': '#eef1f5',
    link: '#8fb8ff',
    'on-accent': '#ffffff',
    hover: '#323842',
    'hover-strong': '#414856',
    selected: '#323842',
    'selected-focus': 'rgba(53, 116, 240, 0.32)',
    // 设置里列表的当前项：压在卡片底色上，比悬停再亮一档（需求 0048）
    'current-item': '#3a404c',
    checked: '#2c3a52',
    'checked-hover': '#33435e',
    'focus-line': 'rgba(91, 156, 246, 0.7)',
    ring: '#3d9b6c',
    drop: 'rgba(53, 116, 240, 0.12)',
    match: 'rgba(219, 147, 46, 0.32)',
    select: '#3574f0',
    'on-select': '#ffffff',
    project: '#3574f0',
    'wash-1': 'rgb(255 255 255 / 3%)',
    'wash-2': 'rgb(255 255 255 / 7.5%)',
    'wash-3': 'rgb(255 255 255 / 11%)',
    'wash-4': 'rgb(255 255 255 / 16%)',
    shade: 'rgb(0 0 0 / 30%)',
    accent: '#20744a',
    'accent-bright': '#7ccba0',
    danger: '#f7796d',
    'danger-strong': '#b4413a',
    'danger-soft': 'rgba(247, 121, 109, 0.1)',
    'danger-soft-fg': '#f3b2ab',
    warning: '#db932e',
    'warning-soft': 'rgba(219, 147, 46, 0.1)',
    'warning-soft-fg': '#e7bf86',
    success: '#6cb17b',
    'info-soft': 'rgba(53, 116, 240, 0.14)',
    // 提示色（需求 0143）：原来 agent对话树未读点的蓝，也是 focus-line 的底色
    info: '#5b9cf6',
    'file-blue': '#5aa2e6',
    'file-yellow': '#e0b85a',
    'file-purple': '#c987e8',
    'file-gray': '#9aa4b1',
    'file-green': '#7ccba0',
    'file-red': '#f0938a',
    'on-file': '#14171b',
    'on-tile': '#ffffff',
    'tile-shadow': '#000000',
    'tile-neutral': '#565c67',
    'syntax-string': '#98c379',
    'syntax-keyword': '#c678dd',
    ...ICON_COLORS,
    ...PLATE_COLORS,
    ...CARD_TYPE_COLORS,
  } satisfies ThemeColors,
  shadows: {
    'shadow-pop': '0 2px 8px rgba(0, 0, 0, 0.35), 0 22px 54px rgba(0, 0, 0, 0.55)',
    'shadow-float': '0 4px 14px rgba(0, 0, 0, 0.45)',
  },
});
