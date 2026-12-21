/** OpenAtelier supplies the dark canvas colors and the default stacks behind user font choices. */
import type { ThemeTokenOverrides } from '@deepseek-ai/dsh-client-ui-theme/client'
import {
  PALETTE_NAMES, PROJECT_COLOR_NAMES, paletteToken, paletteVar, projectColorToken, type PaletteName, type ProjectColorName,
} from '@openatelier/ui-brand/client/palette'

/** Override-layer source; one layer per source, so re-registering replaces it. */
export const THEME_SOURCE = '@openatelier/shell'

/** The palette's values (S6 色板, S8 种类色); only the dark ones are designed, light keeps the same. */
const PALETTE_VALUES: Record<PaletteName, string> = {
  sky: '#33beeb',
  'sky-light': '#90d6f2',
  lime: '#abb74f',
  'lime-light': '#c8d195',
  'lime-deep': '#8a9434',
  orchid: '#d790db',
  apricot: '#f6a97a',
  'apricot-light': '#efbf9f',
  paper: '#ccd1d9',
  graphite: '#8c939b',
}

/** @returns the palette's variables, named by the palette itself. */
function paletteTokens(): ThemeTokenOverrides {
  return Object.fromEntries(PALETTE_NAMES.map(name => [paletteToken(name), { light: PALETTE_VALUES[name], dark: PALETTE_VALUES[name] }]))
}

/** The canvas colors' values: openIdea's nine project colors (令牌.css --project-color-1～9, owner 12-16). */
const PROJECT_COLOR_VALUES: Record<ProjectColorName, string> = {
  orange: '#e08855',
  gold: '#b08b14',
  olive: '#a1a359',
  lake: '#3b92b8',
  blue: '#3574f0',
  rose: '#c84d8f',
  purple: '#955ae0',
  teal: '#24a394',
  green: '#5fad65',
}

/**
 * @param name - a project color from the canvas palette.
 * @returns its unmodified sRGB hex value.
 */
export function projectColorValue(name: ProjectColorName): string {
  return PROJECT_COLOR_VALUES[name]
}

/** @returns the canvas colors' variables, named by the color set itself. */
function projectColorTokens(): ThemeTokenOverrides {
  return Object.fromEntries(PROJECT_COLOR_NAMES.map(name => [
    projectColorToken(name), { light: projectColorValue(name), dark: projectColorValue(name) },
  ]))
}

export const OPENATELIER_THEME_TOKENS: ThemeTokenOverrides = {
  '--oa-window-close': { light: '#ff5f57', dark: '#ff5f57' },
  '--oa-window-minimize': { light: '#febc2e', dark: '#febc2e' },
  '--oa-window-zoom': { light: '#28c840', dark: '#28c840' },
  '--oa-sample-head': { light: '#121315', dark: '#121315' },
  '--dsh-font-family-text-default': {
    light: "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'Helvetica Neue', Helvetica, Arial, sans-serif",
    dark: "'Inter Var', Inter, 'PingFang SC', -apple-system, BlinkMacSystemFont, 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif",
  },
  '--dsh-font-family-code-default': {
    light: "'SF Mono', 'JetBrains Mono', 'Fira Code', Consolas, 'Liberation Mono', Menlo, Courier, 'PingFang SC', 'Microsoft YaHei'",
    dark: "'JetBrains Mono Var', 'JetBrains Mono', ui-monospace, Menlo, 'PingFang SC', monospace",
  },
  '--oa-shell-font-size': { light: '13px', dark: '13px' },
  // Surfaces: canvas, card, popup and the raised fills on them (令牌.css --bg-canvas, --bg-card, --bg-popup, --bg-bubble).
  '--dsw-alias-bg-base': { light: 'rgb(255, 255, 255)', dark: '#26282c' },
  '--dsw-alias-bg-document-preview': { light: 'rgb(235, 238, 242)', dark: '#26282c' },
  '--dsw-alias-bg-layer-1': { light: 'rgb(255, 255, 255)', dark: '#191a1c' },
  '--dsw-alias-bg-layer-2': { light: 'rgb(255, 255, 255)', dark: '#26282c' },
  '--dsw-alias-bg-layer-3': { light: 'rgb(255, 255, 255)', dark: '#26282c' },
  '--dsw-alias-bg-module-platform': { light: 'rgb(245, 246, 247)', dark: '#26282c' },
  '--dsw-alias-bg-overlay': { light: 'rgb(233, 236, 242)', dark: '#33353b' },
  '--dsw-alias-bg-multi-select': { light: 'rgb(245, 246, 247)', dark: 'color-mix(in srgb, var(--oa-tone-primary) 33%, #191a1c)' },
  '--dsw-alias-hovercard-bg': { light: 'rgb(44, 44, 46)', dark: '#26282c' },
  '--dsw-alias-card-fill': { light: 'rgb(250, 250, 250)', dark: '#2e2f30' },
  '--dsw-alias-card-fill-hover': { light: 'rgb(245, 245, 245)', dark: '#33353b' },
  // Tooltips (令牌.css --bg-tooltip, --border-tooltip, --shadow-tooltip; .tip text --fg, keys --fg-faint, second line --fg-muted).
  '--dsw-alias-tooltip-bg': { light: 'rgb(44, 44, 46)', dark: '#33353b' },
  '--dsw-alias-tooltip-border': { light: '#33353b', dark: '#33353b' },
  '--dsw-alias-tooltip-shadow': { light: '0 4px 12px rgba(0, 0, 0, .4)', dark: '0 4px 12px rgba(0, 0, 0, .4)' },
  '--dsw-alias-tooltip-label': { light: '#d1d3d9', dark: '#d1d3d9' },
  '--dsw-alias-tooltip-key': { light: '#6f737a', dark: '#6f737a' },
  '--dsw-alias-tooltip-detail': { light: '#8c8f95', dark: '#8c8f95' },
  '--dsw-alias-toast-bg': { light: 'rgb(53, 54, 56)', dark: '#26282c' },
  '--dsw-alias-menu-group-header-fill': { light: 'rgba(248, 249, 250, 0.94)', dark: 'rgba(38, 40, 44, 0.94)' },
  // Menus (卡片实现规格 9.1): the popup fill without the glass, a 1px edge and separators in --border-popup, rows in --fg
  // filled --bg-selected under the pointer and the keyboard.
  '--dsw-menu-surface-fill': { light: 'rgb(255, 255, 255)', dark: '#26282c' },
  '--dsw-menu-backdrop-filter': { light: 'none', dark: 'none' },
  '--dsw-alias-menu-shadow': {
    light: 'inset 0 0 0 1px var(--oa-border-popup), var(--oa-shadow-popup)',
    dark: 'inset 0 0 0 1px var(--oa-border-popup), var(--oa-shadow-popup)',
  },
  '--dsw-alias-menu-separator': { light: 'var(--oa-border-popup)', dark: 'var(--oa-border-popup)' },
  '--dsh-menu-separator-width': { light: '1px', dark: '1px' },
  '--dsw-alias-menu-label': { light: 'rgb(15, 17, 21)', dark: '#d1d3d9' },
  '--dsw-alias-menu-hover': { light: 'rgba(38, 49, 72, 0.06)', dark: 'color-mix(in srgb, var(--oa-tone-primary) 33%, #191a1c)' },
  '--dsw-alias-illustration-background': { light: 'rgb(245, 247, 250)', dark: '#26282c' },
  '--dsw-alias-markdown-code-block': { light: 'rgb(249, 250, 251)', dark: '#191a1c' },
  '--dsw-alias-markdown-code-block-banner': { light: 'rgb(249, 250, 251)', dark: '#212326' },
  '--dsw-alias-markdown-inline-code': { light: 'rgb(250, 250, 250)', dark: '#2e2f30' },
  '--dsw-alias-markdown-code-segment-selected': { light: 'rgb(255, 255, 255)', dark: '#2e2f30' },
  '--dsw-alias-markdown-code-segment-unselected': { light: 'rgb(241, 243, 245)', dark: '#191a1c' },
  // Hairlines and the selected outline (--card-ring, --border-strong, --card-ring-focus).
  '--dsw-alias-border-l1': { light: 'rgba(0, 0, 0, 0.04)', dark: 'rgba(0, 0, 0, .45)' },
  '--dsw-alias-border-l2-darkmode-thin': { light: 'rgba(0, 0, 0, 0.1)', dark: 'rgba(0, 0, 0, .45)' },
  '--dsw-alias-border-selected': { light: 'rgb(173, 178, 184)', dark: 'color-mix(in srgb, var(--oa-tone-primary) 88%, transparent)' },
  '--dsw-alias-appearance-selected-fill': { light: 'var(--dsw-alias-button-ghost-active-fill)', dark: 'color-mix(in srgb, var(--oa-tone-primary) 21%, #191a1c)' },
  '--dsw-alias-appearance-selected-border': { light: 'rgb(97, 102, 107)', dark: 'color-mix(in srgb, var(--oa-tone-primary) 48%, #191a1c)' },
  // Text, strongest to faintest (--fg-strong, --fg, --fg-secondary, --fg-muted, --fg-faint).
  '--dsw-alias-label-primary': { light: 'rgb(15, 17, 21)', dark: '#dfe1e5' },
  '--dsw-alias-label-primary-bluish': { light: 'rgb(14, 48, 116)', dark: '#dfe1e5' },
  '--dsw-alias-label-primary-dimmed': { light: 'rgb(21, 21, 23)', dark: '#d1d3d9' },
  '--dsw-alias-label-secondary': { light: 'rgb(97, 102, 107)', dark: '#9fa2a8' },
  '--dsw-alias-label-tertiary': { light: 'rgb(129, 133, 140)', dark: '#8c8f95' },
  '--dsw-alias-label-caption': { light: 'rgb(173, 178, 184)', dark: '#6f737a' },
  '--dsw-alias-label-dimmed': { light: 'rgb(225, 229, 238)', dark: '#4b5059' },
  '--dsw-alias-hovercard-label-primary': { light: 'rgb(255, 255, 255)', dark: '#dfe1e5' },
  '--dsw-alias-hovercard-label-secondary': { light: 'rgb(207, 211, 214)', dark: '#9fa2a8' },
  '--dsw-alias-hovercard-label-tertiary': { light: 'rgb(173, 178, 184)', dark: '#8c8f95' },
  '--dsw-alias-menu-icon': { light: 'rgb(53, 54, 56)', dark: '#ced0d6' },
  '--dsw-alias-label-document-preview': { light: 'rgb(97, 102, 107)', dark: '#9fa2a8' },
  '--dsw-alias-brand-primary': { light: 'rgb(15, 17, 21)', dark: 'var(--oa-accent-fill)' },
  '--dsw-alias-button-primary-hover': { light: 'rgb(67, 69, 74)', dark: 'var(--oa-accent-fill-hover)' },
  '--dsw-alias-button-primary-dimmed': { light: 'rgb(235, 238, 242)', dark: '#2e2f30' },
  '--dsw-alias-label-primary-foreground': { light: 'rgb(255, 255, 255)', dark: 'var(--oa-fg-on-accent)' },
  '--dsw-alias-button-info-fill': { light: 'rgb(65, 118, 230)', dark: 'var(--oa-accent-fill)' },
  '--dsw-alias-button-info-hover': { light: 'rgb(122, 170, 255)', dark: 'var(--oa-accent-fill-hover)' },
  '--dsw-alias-link': { light: 'rgb(65, 118, 230)', dark: '#71a1fe' },
  '--dsw-alias-toast-action': { light: 'rgb(122, 170, 255)', dark: '#71a1fe' },
  '--dsw-alias-state-business-primary': { light: 'rgb(65, 118, 230)', dark: 'var(--oa-accent-fill)' },
  '--dsw-alias-trajectory-accent': { light: 'rgb(59, 130, 246)', dark: 'var(--oa-tone-primary)' },
  // Hover and pressed fills (--bg-hover, --bg-pressed) and the ghost and floating buttons.
  '--dsw-alias-interactive-bg-hover': { light: 'rgba(38, 49, 72, 0.06)', dark: '#ffffff17' },
  '--dsw-alias-interactive-bg-active': { light: 'rgba(38, 49, 72, 0.1)', dark: '#ffffff29' },
  '--dsw-alias-interactive-bg-hover-solid': { light: 'rgb(241, 243, 245)', dark: '#2e2f30' },
  '--dsw-alias-button-ghost-active-fill': { light: 'rgb(235, 238, 242)', dark: '#33353b' },
  '--dsw-alias-button-ghost-active-border': { light: 'rgb(151, 157, 166)', dark: '#40434a' },
  '--dsw-alias-button-ghost-active-hover': { light: 'rgb(233, 236, 242)', dark: '#40434a' },
  '--dsw-alias-button-elevated-fill': { light: 'rgb(255, 255, 255)', dark: '#2e2f30' },
  '--dsw-alias-button-floating-fill': { light: 'rgb(255, 255, 255)', dark: '#26282c' },
  '--dsw-alias-button-floating-hover': { light: 'rgb(241, 243, 245)', dark: '#2e2f30' },
  // Status colors (--success, --danger, --warning).
  '--dsw-alias-state-success-primary': { light: 'rgb(34, 197, 94)', dark: '#6db083' },
  '--dsw-alias-state-success-secondary': { light: 'rgb(78, 209, 126)', dark: '#6db083' },
  '--dsw-alias-state-error-primary': { light: 'rgb(236, 19, 19)', dark: '#f57e84' },
  '--dsw-alias-state-error-secondary': { light: 'rgb(242, 90, 90)', dark: '#f57e84' },
  '--dsw-alias-state-warn-primary': { light: 'rgb(245, 158, 11)', dark: '#d59637' },
  '--dsw-alias-state-warn-secondary': { light: 'rgb(247, 173, 49)', dark: '#d59637' },
  '--dsw-alias-state-warn-label': { light: 'rgb(221, 134, 41)', dark: '#d59637' },
  '--dsw-alias-hovercard-state-error': { light: 'rgb(242, 90, 90)', dark: '#f57e84' },
  // Scrollbar thumbs (--scrollbar, --scrollbar-hover).
  '--dsw-alias-scrollbar-bg-l1': { light: 'rgb(229, 229, 229)', dark: 'rgba(255, 255, 255, 0.18)' },
  '--dsw-alias-scrollbar-bg-l2': { light: 'rgb(229, 229, 229)', dark: 'rgba(255, 255, 255, 0.18)' },
  '--dsw-alias-scrollbar-hover-l1': { light: 'rgb(212, 212, 212)', dark: 'rgba(255, 255, 255, 0.34)' },
  '--dsw-alias-scrollbar-hover-l2': { light: 'rgb(212, 212, 212)', dark: 'rgba(255, 255, 255, 0.34)' },
  // Canvas: the dot grid shown while a card is moved or resized (演示页 30-卡片.css .canvas.arranging), card shadows
  // (--card-shadow, --card-shadow-focus), and the selected tab on
  // other cards and on the focused card (--bg-tab-inactive / --border-tab-inactive, --bg-tab-selected / --border-tab-selected).
  '--oa-canvas-dot': { light: 'rgba(0, 0, 0, 0.08)', dark: 'rgba(255, 255, 255, .09)' },
  '--oa-card-shadow': {
    light: '0 1px 2px rgba(0, 0, 0, 0.08), 0 10px 28px -10px rgba(0, 0, 0, 0.18)',
    dark: '0 1px 0 #111214, 0 2px 6px rgba(0, 0, 0, .30), 0 12px 24px -6px rgba(0, 0, 0, .50), 0 32px 64px -14px rgba(0, 0, 0, .72)',
  },
  // Snap guides while a card is moved (令牌.css --guide).
  '--oa-guide': { light: '#ef6aa3', dark: 'var(--oa-tone-secondary)' },
  // Merging a moved card into another as tabs (令牌.css --merge, --merge-bg): the target's ring, header and insert line.
  '--oa-merge': { light: '#5fb878', dark: 'var(--oa-tone-secondary)' },
  '--oa-merge-bg': { light: 'rgba(95, 184, 120, 0.14)', dark: 'rgba(61, 214, 195, .14)' },
  // The 1px divider and keycap outline (令牌.css --border). DSH's border tokens are 0.5px hairlines by rule;
  // openIdea draws these lines a full pixel wide.
  '--oa-border': { light: '#ebecf0', dark: '#26282c' },
  // Popups floating on the canvas (令牌.css --border-popup, --shadow-popup), text fields in them (--bg-field,
  // --border-strong), the fixed ring of a pinned card and the folder icon's fill (expui nodes/folder_dark).
  '--oa-border-popup': { light: '#d3d5db', dark: '#33353b' },
  '--oa-shadow-popup': {
    light: '0 6px 20px rgba(0, 0, 0, 0.15), 0 0 0 0.5px rgba(0, 0, 0, 0.2)',
    dark: '0 6px 20px rgba(0, 0, 0, .45)',
  },
  '--oa-card-strip': {
    light: 'var(--dsw-alias-bg-layer-1)',
    dark: 'rgb(from var(--dsw-alias-bg-layer-1) calc(r - 7) calc(g - 7) calc(b - 7))',
  },
  '--oa-bg-field': { light: '#ffffff', dark: '#191a1c' },
  '--oa-border-strong': { light: '#c9ccd6', dark: '#40434a' },
  // The composer's queue, hint and quick-start surfaces (令牌.css --bg-elev): one step up from a card toward a popup;
  // 65 : 35 lands on the draft's #212326 exactly.
  '--oa-bg-elev': {
    light: 'color-mix(in srgb, var(--dsw-alias-bg-layer-2) 65%, var(--dsw-alias-bg-layer-1))',
    dark: 'color-mix(in srgb, var(--dsw-alias-bg-layer-2) 65%, var(--dsw-alias-bg-layer-1))',
  },
  // The composer field's edge (令牌.css --border-field): the popup edge's value today, named apart so the two can split.
  '--oa-border-field': { light: 'var(--oa-border-popup)', dark: 'var(--oa-border-popup)' },
  // The composer's failed-send strip and danger mode (令牌.css: --danger mixed 62 : 38 with white): danger text on a
  // faint danger ground.
  '--oa-danger-soft-fg': {
    light: 'color-mix(in srgb, var(--dsw-alias-state-error-primary) 62%, #ffffff)',
    dark: 'color-mix(in srgb, var(--dsw-alias-state-error-primary) 62%, #ffffff)',
  },
  // The bright point of the composer's decorative light (令牌.css: the primary tone mixed 25 : 75 with white).
  '--oa-glow-spark': {
    light: 'color-mix(in srgb, var(--oa-tone-primary) 25%, #ffffff)',
    dark: 'color-mix(in srgb, var(--oa-tone-primary) 25%, #ffffff)',
  },
  '--oa-pinned-ring': { light: '#3574f0', dark: '#9b7cff' },
  '--oa-card-shadow-focus': {
    light: '0 1px 2px rgba(0, 0, 0, 0.1), 0 18px 44px -14px rgba(0, 0, 0, 0.24)',
    dark: '0 0 0 4px color-mix(in srgb, var(--oa-tone-primary) 14%, transparent), 0 0 40px -6px color-mix(in srgb, var(--oa-tone-primary) 42%, transparent), 0 1px 0 #111214, 0 14px 28px -6px rgba(0, 0, 0, .58), 0 38px 72px -14px rgba(0, 0, 0, .82)',
  },
  '--oa-tab-inactive-fill': { light: '#ebecf0', dark: '#26282c' },
  '--oa-tab-inactive-stroke': { light: '#d3d5db', dark: '#40434a' },
  '--oa-tab-selected-fill': { light: '#dbe6fb', dark: 'color-mix(in srgb, var(--oa-tone-primary) 21%, #191a1c)' },
  '--oa-tab-selected-stroke': { light: '#a9c1f3', dark: 'color-mix(in srgb, var(--oa-tone-primary) 48%, #191a1c)' },
  // The primary tone follows the shown canvas (accent.ts). Guides, merges and running keep the secondary tone.
  '--oa-tone-secondary': { light: '#3dd6c3', dark: '#3dd6c3' },
  '--oa-guide-glow': { light: '0 0 6px rgba(61, 214, 195, .55)', dark: '0 0 6px rgba(61, 214, 195, .55)' },
  '--oa-guide-fg': { light: '#101214', dark: '#101214' },
  '--oa-unread': { light: 'var(--oa-tone-primary)', dark: 'var(--oa-tone-primary)' },
  '--oa-status-running': { light: 'var(--oa-tone-secondary)', dark: 'var(--oa-tone-secondary)' },
  '--oa-action-text': { light: 'var(--oa-tone-primary)', dark: 'var(--oa-tone-primary)' },
  '--oa-focus-ring': { light: 'var(--oa-tone-primary)', dark: 'var(--oa-tone-primary)' },
  '--oa-attention': { light: '#d59637', dark: '#d59637' },
  // A short strip that needs a look (令牌.css --attention-bg): the linkage panel's 「没有能显示它的卡片」 and 「选的卡关了」.
  '--oa-attention-bg': {
    light: 'color-mix(in srgb, var(--oa-attention) 12%, transparent)',
    dark: 'color-mix(in srgb, var(--oa-attention) 12%, transparent)',
  },
  // A card's corners, wherever a card is drawn: the card, its header and body, a tab dragged off it, the ghost of a
  // moved one (令牌.css --radius-island).
  '--oa-radius-island': { light: '10px', dark: '10px' },
  '--oa-card-head-bg': {
    light: 'linear-gradient(180deg, #2e2f36 0%, #1b1c1f 100%)',
    dark: 'linear-gradient(180deg, #2e2f36 0%, #1b1c1f 100%)',
  },
  '--oa-card-rim': {
    light: 'inset 0 1px 0 rgba(255, 255, 255, .22), inset 0 0 0 1px rgba(255, 255, 255, .08), inset 0 -1px 0 rgba(0, 0, 0, .65)',
    dark: 'inset 0 1px 0 rgba(255, 255, 255, .22), inset 0 0 0 1px rgba(255, 255, 255, .08), inset 0 -1px 0 rgba(0, 0, 0, .65)',
  },
  '--oa-card-rim-focus': {
    light: 'inset 0 1px 0 rgba(208, 196, 255, .56), inset 0 0 0 1px rgba(155, 124, 255, .29), inset 0 -1px 0 rgba(0, 0, 0, .55)',
    dark: 'inset 0 1px 0 color-mix(in srgb, color-mix(in srgb, var(--oa-tone-primary) 46%, #ffffff) 56%, transparent), inset 0 0 0 1px color-mix(in srgb, var(--oa-tone-primary) 29%, transparent), inset 0 -1px 0 rgba(0, 0, 0, .55)',
  },
  '--oa-card-shadow-drag': {
    light: '0 0 0 1px #9b7cff, 0 0 0 4px rgba(155, 124, 255, .18), 0 0 52px -4px rgba(155, 124, 255, .50), 0 2px 0 #111214, 0 12px 24px rgba(0, 0, 0, .45), 0 30px 48px -6px rgba(0, 0, 0, .55), 0 56px 72px -18px rgba(0, 0, 0, .70)',
    dark: '0 0 0 1px var(--oa-tone-primary), 0 0 0 4px color-mix(in srgb, var(--oa-tone-primary) 18%, transparent), 0 0 52px -4px color-mix(in srgb, var(--oa-tone-primary) 50%, transparent), 0 2px 0 #111214, 0 12px 24px rgba(0, 0, 0, .45), 0 30px 48px -6px rgba(0, 0, 0, .55), 0 56px 72px -18px rgba(0, 0, 0, .70)',
  },
  '--oa-card-shadow-pinned': {
    light: '0 0 0 1px rgba(155, 124, 255, .42), 0 1px 0 #111214, 0 3px 8px rgba(0, 0, 0, .32), 0 26px 56px -14px rgba(0, 0, 0, .76)',
    dark: '0 0 0 1px color-mix(in srgb, var(--oa-pinned-ring) 42%, transparent), 0 1px 0 #111214, 0 3px 8px rgba(0, 0, 0, .32), 0 26px 56px -14px rgba(0, 0, 0, .76)',
  },
  // What floats on the canvas in a card's material: the panels off the bars, the minimap (令牌.css --shadow-float).
  '--oa-shadow-float': {
    light: '0 0 0 1px rgba(0, 0, 0, .45), 0 1px 0 #111214, 0 2px 6px rgba(0, 0, 0, .30), 0 12px 24px -6px rgba(0, 0, 0, .50), 0 32px 64px -14px rgba(0, 0, 0, .72)',
    dark: '0 0 0 1px rgba(0, 0, 0, .45), 0 1px 0 #111214, 0 2px 6px rgba(0, 0, 0, .30), 0 12px 24px -6px rgba(0, 0, 0, .50), 0 32px 64px -14px rgba(0, 0, 0, .72)',
  },
  '--oa-shadow-drag-chip': { light: '0 10px 26px rgba(0, 0, 0, .6)', dark: '0 10px 26px rgba(0, 0, 0, .6)' },
  '--oa-bg-ghost': { light: 'rgba(255, 255, 255, .018)', dark: 'rgba(255, 255, 255, .018)' },
  '--oa-scrim': { light: 'rgba(10, 11, 13, .35)', dark: 'rgba(10, 11, 13, .35)' },
  // The glow of the shown canvas's color from the window's top-left corner (owner 12-17).
  ...projectColorTokens(),
  '--oa-canvas-glow-angle': { light: '135deg', dark: '135deg' },
  '--oa-canvas-glow-strength': { light: '18%', dark: '18%' },
  '--oa-canvas-glow-reach': { light: '70%', dark: '70%' },
  // Each kind picks its own colour and its outgoing link colours from the same palette.
  ...paletteTokens(),
  '--oa-kind-chat': { light: paletteVar('sky'), dark: paletteVar('sky') },
  '--oa-kind-sessions': { light: paletteVar('sky-light'), dark: paletteVar('sky-light') },
  '--oa-kind-editor': { light: paletteVar('lime'), dark: paletteVar('lime') },
  '--oa-kind-diff': { light: paletteVar('lime-light'), dark: paletteVar('lime-light') },
  '--oa-kind-git': { light: paletteVar('lime-deep'), dark: paletteVar('lime-deep') },
  '--oa-kind-browser': { light: paletteVar('orchid'), dark: paletteVar('orchid') },
  '--oa-kind-image': { light: paletteVar('apricot'), dark: paletteVar('apricot') },
  '--oa-kind-doc': { light: paletteVar('paper'), dark: paletteVar('paper') },
  '--oa-kind-files': { light: paletteVar('apricot-light'), dark: paletteVar('apricot-light') },
  '--oa-kind-terminal': { light: paletteVar('graphite'), dark: paletteVar('graphite') },
  // Badges, notices, search hits and the shell's own parts (S11, S12): counts, neutral badges, the notice row, its
  // amber variant, separators and switches.
  '--oa-fg-on-tone': { light: '#ffffff', dark: '#191a1c' },
  '--oa-badge-bg': { light: '#33353b', dark: '#33353b' },
  '--oa-badge-fg': { light: '#dfe1e5', dark: '#dfe1e5' },
  '--oa-badge-bg-hover': { light: '#3a3c44', dark: '#3a3c44' },
  // The zoom chip's faint fill, and the lighter one under the pointer (令牌.css --zoom-pill-bg, S11 1.2 丁, 主人 12-19).
  '--oa-zoom-pill-bg': { light: 'rgba(38, 49, 72, 0.06)', dark: 'rgba(255, 255, 255, .06)' },
  '--oa-zoom-pill-bg-hover': { light: 'rgba(38, 49, 72, 0.11)', dark: 'rgba(255, 255, 255, .11)' },
  '--oa-notice-tail': { light: '#24252a', dark: '#24252a' },
  '--oa-notice-bg': {
    light: 'color-mix(in srgb, var(--oa-tone-primary) 16%, var(--oa-notice-tail))',
    dark: 'color-mix(in srgb, var(--oa-tone-primary) 16%, var(--oa-notice-tail))',
  },
  '--oa-notice-ring': {
    light: 'color-mix(in srgb, var(--oa-tone-primary) 38%, transparent)',
    dark: 'color-mix(in srgb, var(--oa-tone-primary) 38%, transparent)',
  },
  '--oa-notice-bg-attention': {
    light: 'color-mix(in srgb, var(--oa-attention) 16%, var(--oa-notice-tail))',
    dark: 'color-mix(in srgb, var(--oa-attention) 16%, var(--oa-notice-tail))',
  },
  '--oa-notice-ring-attention': {
    light: 'color-mix(in srgb, var(--oa-attention) 38%, transparent)',
    dark: 'color-mix(in srgb, var(--oa-attention) 38%, transparent)',
  },
  // The one easing of the interface (令牌.css --ease).
  '--oa-ease': { light: 'cubic-bezier(.2, 0, 0, 1)', dark: 'cubic-bezier(.2, 0, 0, 1)' },
  // The shadow under the line rolling out of the bell (S11 2.8 .ticker).
  '--oa-shadow-notice': { light: '0 4px 14px rgba(0, 0, 0, .35)', dark: '0 4px 14px rgba(0, 0, 0, .35)' },
  // A quiet strip inside a panel, as the notice center's 「勿扰开着」 (全局入口.html .dndbar).
  '--oa-bg-strip': { light: 'rgba(255, 255, 255, .04)', dark: 'rgba(255, 255, 255, .04)' },
  // The small block a search step's crumb sits in (搜索.html .pq .q .crumb).
  '--oa-bg-crumb': { light: 'rgba(255, 255, 255, .06)', dark: 'rgba(255, 255, 255, .06)' },
  // A small tag at a list row's right, as the search panel's 「当前」 (搜索.html .prow .m .cur), and on the selected row.
  '--oa-bg-tag': { light: 'rgba(255, 255, 255, .07)', dark: 'rgba(255, 255, 255, .07)' },
  '--oa-bg-tag-selected': { light: 'rgba(255, 255, 255, .12)', dark: 'rgba(255, 255, 255, .12)' },
  '--oa-bg-list-match': { light: '#ba9752', dark: '#ba9752' },
  '--oa-fg-list-match': { light: '#191a1c', dark: '#191a1c' },
  '--oa-separator': { light: '#3a3c41', dark: '#3a3c41' },
  '--oa-fg-on-attention': { light: '#1d1405', dark: '#1d1405' },
  '--oa-attention-fg': { light: '#f0c477', dark: '#f0c477' },
  '--oa-fg-on-selected-muted': { light: '#c8bdff', dark: 'color-mix(in srgb, var(--oa-tone-primary) 52%, #ffffff)' },
  // A card's state (S7 cards.css): the ground of a grey chip and of a badge, the read-only strip at a card's foot, and
  // the words of a primary way out on the selected-tab ground.
  '--oa-status-quiet-bg': { light: '#2a2b30', dark: '#2a2b30' },
  '--oa-status-strip-bg': { light: '#1d1e21', dark: '#1d1e21' },
  '--oa-fg-on-selected': { light: '#ddd3ff', dark: 'color-mix(in srgb, var(--oa-tone-primary) 33%, #ffffff)' },
  // The icons of a card header's buttons and of other toolbars (令牌.css --fg-icon).
  '--oa-fg-icon': { light: '#3c3e44', dark: '#ced0d6' },
  '--oa-switch-knob-off': { light: '#9a9da4', dark: '#9a9da4' },
  '--oa-shadow-dialog': {
    light: '0 10px 24px rgba(0, 0, 0, .35), 0 24px 72px rgba(0, 0, 0, .45)',
    dark: '0 10px 24px rgba(0, 0, 0, .35), 0 24px 72px rgba(0, 0, 0, .45)',
  },
}
