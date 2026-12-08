import { defineTheme, LIGHT_THEME_ID, type ThemeColors } from '@openatelier/sdk';
import { CARD_TYPE_COLORS } from './card-type-colors.ts';

/**
 * 浅色（需求 0103）：白底卡片、浅灰外框、淡蓝选中。
 *
 * 色值取自 GitHub Primer primitives 7.17.1 的浅色（npm `@primer/primitives`，MIT，Copyright (c) 2018 GitHub Inc.，
 * https://github.com/primer/primitives）；只借取值，不引入这个包。维护者是在 codePilot 的 github 主题族里看中的这组颜色，
 * 那一份的值就是 Primer 的，这里直接从 Primer 取。注释里写的是对应的 Primer 令牌或色阶。
 */
export const lightTheme = defineTheme({
  id: LIGHT_THEME_ID,
  title: { 'zh-CN': '浅色', en: 'Light' },
  kind: 'light',
  colors: {
    chrome: '#f6f8fa', // canvas.subtle
    'project-tint': 'color-mix(in srgb, #0969da 10%, transparent)',
    canvas: '#eaeef2', // gray.1
    'canvas-edge': '#d0d7de', // border.default
    island: '#ffffff', // canvas.default
    'card-border': '#d0d7de',
    field: '#ffffff',
    'field-border': '#d0d7de',
    popover: '#ffffff', // canvas.overlay
    menu: '#ffffff',
    'menu-border': '#d0d7de',
    scrim: 'rgba(0, 0, 0, 0.18)',
    'code-surface': '#f6f8fa', // canvas.inset
    'code-border': '#d0d7de',
    'code-gap': '#eaeef2',
    border: '#d0d7deb3', // border.muted
    'border-strong': '#afb8c1', // gray.3
    outline: '#8c959f', // gray.4
    guide: '#d0d7deb3',
    fg: '#1f2328', // fg.default
    'fg-muted': '#636c76', // fg.muted
    'fg-xmuted': '#6e7781', // fg.subtle
    icon: '#636c76',
    link: '#0969da', // accent.fg
    'on-accent': '#ffffff', // fg.onEmphasis
    hover: 'rgba(208, 215, 222, 0.32)',
    'hover-strong': 'rgba(208, 215, 222, 0.48)',
    selected: '#eaeef2',
    'selected-focus': '#ddf4ff', // accent.subtle
    'current-item': '#eaeef2',
    checked: '#ddf4ff',
    'checked-hover': '#b6e3ff', // blue.1
    'focus-line': '#0969da',
    ring: '#0969da',
    drop: 'rgba(9, 105, 218, 0.1)',
    match: '#fff8c5', // attention.subtle
    select: '#ddf4ff',
    'on-select': '#1f2328',
    project: '#0969da',
    'wash-1': 'rgb(31 35 40 / 3%)',
    'wash-2': 'rgb(31 35 40 / 5%)',
    'wash-3': 'rgb(31 35 40 / 8%)',
    'wash-4': 'rgb(31 35 40 / 12%)',
    shade: 'rgb(31 35 40 / 6%)',
    accent: '#0969da', // accent.emphasis
    'accent-bright': '#1a7f37', // success.fg
    danger: '#d1242f', // danger.fg
    'danger-strong': '#cf222e', // danger.emphasis
    'danger-soft': '#ffebe9', // danger.subtle
    'danger-soft-fg': '#d1242f',
    warning: '#9a6700', // attention.fg
    'warning-soft': '#fff8c5',
    'warning-soft-fg': '#9a6700',
    success: '#1a7f37',
    'info-soft': '#ddf4ff',
    // 提示色（需求 0143）：accent.fg
    info: '#0969da',
    'file-blue': '#218bff', // blue.4
    'file-yellow': '#bf8700', // yellow.4
    'file-purple': '#8250df', // purple.5
    'file-gray': '#6e7781', // gray.5
    'file-green': '#2da44e', // green.4
    'file-red': '#fa4549', // red.4
    'on-file': '#ffffff',
    // 方块是固定色，压在上面的白图标、白高光和黑的暗端跟深色一样
    'on-tile': '#ffffff',
    'tile-shadow': '#000000',
    'tile-neutral': '#6e7781', // gray-5
    'code-fg': '#1f2328',
    'code-line-number': '#8c959f',
    'syntax-comment': '#57606a', // prettylights.syntax.comment
    'syntax-string': '#0a3069', // prettylights.syntax.string
    'syntax-number': '#0550ae', // prettylights.syntax.constant
    'syntax-keyword': '#cf222e', // prettylights.syntax.keyword
    'syntax-type': '#953800', // prettylights.syntax.variable
    'syntax-function': '#6639ba', // prettylights.syntax.entity
    'syntax-property': '#0550ae',
    'syntax-tag': '#116329', // prettylights.syntax.entityTag
    'diff-added': '#dafbe1', // diffBlob.addition.lineBg
    'diff-removed': '#ffebe9', // diffBlob.deletion.lineBg
    'diff-added-fg': '#116329', // prettylights markup.inserted.text
    'diff-removed-fg': '#82071e', // prettylights markup.deleted.text
    // 数据图的系列色（需求 0143）：跟深色同一组色相，不是 Primer 的；保住色相和彩度、只调暗亮度，在 code-surface、island 上都过 3:1
    'chart-1': '#257de0',
    'chart-2': '#e6651f',
    'chart-3': '#039f80',
    'chart-4': '#be8103',
    'chart-5': '#d66996',
    'chart-6': '#008a17',
    // 装饰光（需求 0149）：深色那三种在白底上太淡，换成同色相、在 island 上过 3:1 的；亮点在白底上用深蓝
    'glow-1': '#2da44e',
    'glow-2': '#218bff',
    'glow-3': '#a475f9',
    'glow-spark': '#0550ae',
    ...CARD_TYPE_COLORS,
  } satisfies ThemeColors,
  shadows: {
    'shadow-pop': '0 8px 24px rgba(140, 149, 159, 0.2)', // shadow.large
    'shadow-float': '0 3px 6px rgba(140, 149, 159, 0.15)', // shadow.medium
  },
});
