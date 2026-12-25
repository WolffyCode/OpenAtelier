/**
 * OpenAtelier's theme over DSH's: the dark colors and the default stacks behind user font choices. The dark values are
 * One Dark Pro Flat's (主人 12-21; packages/oa/NOTICE), three steps of lightness: the canvas, popups and fields darkest,
 * a card one step up, a bubble or a selected row one more. Light values only have to be valid.
 * @module
 */
import type { ThemeTokenOverrides } from '@deepseek-ai/dsh-client-ui-theme/client'
import {
  PALETTE_NAMES, PROJECT_COLOR_NAMES, paletteToken, projectColorToken, type PaletteName, type ProjectColorName,
} from '@openatelier/ui-brand/client/palette'

/** Override-layer source; one layer per source, so re-registering replaces it. */
export const THEME_SOURCE = '@openatelier/shell'

/** The palette's values (S6 色板, S8 种类色), One Dark Pro's; only the dark ones are designed, light keeps the same. */
const PALETTE_VALUES: Record<PaletteName, string> = {
  sky: '#61afef',
  'sky-light': '#8cc5f3',
  lime: '#98c379',
  'lime-light': '#b9d6a3',
  'lime-deep': '#7da862',
  orchid: '#c678dd',
  apricot: '#d19a66',
  'apricot-light': '#e5c07b',
  paper: '#abb2bf',
  graphite: '#8b919c',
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

/** @returns the canvas colors' variables, named by the color set itself. */
function projectColorTokens(): ThemeTokenOverrides {
  return Object.fromEntries(PROJECT_COLOR_NAMES.map(name => [
    projectColorToken(name), { light: PROJECT_COLOR_VALUES[name], dark: PROJECT_COLOR_VALUES[name] },
  ]))
}

export const OPENATELIER_THEME_TOKENS: ThemeTokenOverrides = {
  '--oa-window-close': { light: '#ff5f57', dark: '#ff5f57' },
  '--oa-window-minimize': { light: '#febc2e', dark: '#febc2e' },
  '--oa-window-zoom': { light: '#28c840', dark: '#28c840' },
  '--dsh-font-family-text-default': {
    light: "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'Helvetica Neue', Helvetica, Arial, sans-serif",
    dark: "'Inter Var', Inter, 'PingFang SC', -apple-system, BlinkMacSystemFont, 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif",
  },
  '--dsh-font-family-code-default': {
    light: "'SF Mono', 'JetBrains Mono', 'Fira Code', Consolas, 'Liberation Mono', Menlo, Courier, 'PingFang SC', 'Microsoft YaHei'",
    dark: "'JetBrains Mono Var', 'JetBrains Mono', ui-monospace, Menlo, 'PingFang SC', monospace",
  },
  // Surfaces: canvas, card, popup and the raised fills on them.
  '--dsw-alias-bg-base': { light: 'rgb(255, 255, 255)', dark: '#21252b' },
  '--dsw-alias-bg-document-preview': { light: 'rgb(235, 238, 242)', dark: '#21252b' },
  '--dsw-alias-bg-layer-1': { light: 'rgb(255, 255, 255)', dark: '#282c34' },
  '--dsw-alias-bg-layer-2': { light: 'rgb(255, 255, 255)', dark: '#21252b' },
  '--dsw-alias-bg-layer-3': { light: 'rgb(255, 255, 255)', dark: '#21252b' },
  '--dsw-alias-bg-module-platform': { light: 'rgb(245, 246, 247)', dark: '#21252b' },
  '--dsw-alias-bg-overlay': { light: 'rgb(233, 236, 242)', dark: '#323842' },
  '--dsw-alias-bg-multi-select': { light: 'rgb(245, 246, 247)', dark: '#323842' },
  '--dsw-alias-hovercard-bg': { light: 'rgb(44, 44, 46)', dark: '#21252b' },
  '--dsw-alias-card-fill': { light: 'rgb(250, 250, 250)', dark: '#2f343e' },
  '--dsw-alias-card-fill-hover': { light: 'rgb(245, 245, 245)', dark: '#353b46' },
  // Tooltips: darker than the canvas, so they stand out over it and over a card.
  '--dsw-alias-tooltip-bg': { light: 'rgb(44, 44, 46)', dark: '#181a1f' },
  '--dsw-alias-tooltip-border': { light: '#33353b', dark: '#3a404b' },
  '--dsw-alias-tooltip-shadow': { light: '0 4px 12px rgba(0, 0, 0, .4)', dark: '0 4px 12px rgba(0, 0, 0, .4)' },
  '--dsw-alias-tooltip-label': { light: '#d1d3d9', dark: '#c7ccd6' },
  '--dsw-alias-tooltip-key': { light: '#6f737a', dark: '#8e939d' },
  '--dsw-alias-tooltip-detail': { light: '#8c8f95', dark: '#969aa4' },
  '--dsw-alias-toast-bg': { light: 'rgb(53, 54, 56)', dark: '#21252b' },
  '--dsw-alias-menu-group-header-fill': { light: 'rgba(248, 249, 250, 0.94)', dark: 'rgba(33, 37, 43, .94)' },
  // Menus (卡片实现规格 9.1): the popup fill without the glass, a 1px edge and separators in the popup border. The edge is
  // drawn outside: the menu's material lies over an inset one.
  '--dsw-menu-surface-fill': { light: 'rgb(255, 255, 255)', dark: '#21252b' },
  '--dsw-menu-backdrop-filter': { light: 'none', dark: 'none' },
  '--dsw-alias-menu-shadow': {
    light: '0 0 0 1px var(--oa-border-popup), var(--oa-shadow-popup)',
    dark: '0 0 0 1px var(--oa-border-popup), var(--oa-shadow-popup)',
  },
  '--dsw-alias-menu-separator': { light: 'var(--oa-border-popup)', dark: 'var(--oa-border-popup)' },
  '--dsh-menu-separator-width': { light: '1px', dark: '1px' },
  '--dsw-alias-menu-label': { light: 'rgb(15, 17, 21)', dark: '#c7ccd6' },
  '--dsw-alias-menu-hover': { light: 'rgba(38, 49, 72, 0.06)', dark: '#323842' },
  '--dsw-alias-illustration-background': { light: 'rgb(245, 247, 250)', dark: '#21252b' },
  '--dsw-alias-markdown-code-block': { light: 'rgb(249, 250, 251)', dark: '#21252b' },
  '--dsw-alias-markdown-code-block-banner': { light: 'rgb(249, 250, 251)', dark: '#21252b' },
  '--dsw-alias-markdown-inline-code': { light: 'rgb(250, 250, 250)', dark: '#323842' },
  '--dsw-alias-markdown-code-segment-selected': { light: 'rgb(255, 255, 255)', dark: '#323842' },
  '--dsw-alias-markdown-code-segment-unselected': { light: 'rgb(241, 243, 245)', dark: '#21252b' },
  // Hairlines and the selected outline.
  '--dsw-alias-border-l1': { light: 'rgba(0, 0, 0, 0.04)', dark: '#3a404b' },
  '--dsw-alias-border-l2-darkmode-thin': { light: 'rgba(0, 0, 0, 0.1)', dark: '#3a404b' },
  '--dsw-alias-border-l2': { light: 'rgba(0, 0, 0, 0.1)', dark: '#3a424f' },
  '--dsw-alias-border-l3': { light: 'rgba(0, 0, 0, 0.12)', dark: '#404754' },
  '--dsw-alias-border-l4': { light: 'rgba(0, 0, 0, 0.16)', dark: '#4b5362' },
  '--dsw-alias-border-inverted': { light: 'rgba(0, 0, 0, 0)', dark: 'rgba(171, 178, 191, .08)' },
  '--dsw-alias-border-inverted2': { light: 'rgba(0, 0, 0, 0)', dark: 'rgba(171, 178, 191, .1)' },
  '--dsw-alias-border-selected': { light: 'rgb(173, 178, 184)', dark: 'var(--dsw-alias-appearance-selected-border)' },
  '--dsw-alias-appearance-selected-fill': { light: 'var(--dsw-alias-button-ghost-active-fill)', dark: '#303b53' },
  '--dsw-alias-appearance-selected-border': { light: 'rgb(97, 102, 107)', dark: '#5072ad' },
  // Text, strongest to faintest; the faintest is lighter than One Dark Pro's comment grey, which keeps only 2.3:1 on a card.
  '--dsw-alias-label-primary': { light: 'rgb(15, 17, 21)', dark: '#c7ccd6' },
  '--dsw-alias-label-primary-bluish': { light: 'rgb(14, 48, 116)', dark: '#c7ccd6' },
  '--dsw-alias-label-primary-dimmed': { light: 'rgb(21, 21, 23)', dark: '#abb2bf' },
  '--dsw-alias-label-secondary': { light: 'rgb(97, 102, 107)', dark: '#969aa4' },
  '--dsw-alias-label-tertiary': { light: 'rgb(129, 133, 140)', dark: '#8e939d' },
  '--dsw-alias-label-caption': { light: 'rgb(173, 178, 184)', dark: '#717a87' },
  '--dsw-alias-label-dimmed': { light: 'rgb(225, 229, 238)', dark: '#717a87' },
  '--dsw-alias-hovercard-label-primary': { light: 'rgb(255, 255, 255)', dark: '#c7ccd6' },
  '--dsw-alias-hovercard-label-secondary': { light: 'rgb(207, 211, 214)', dark: '#969aa4' },
  '--dsw-alias-hovercard-label-tertiary': { light: 'rgb(173, 178, 184)', dark: '#8e939d' },
  '--dsw-alias-menu-icon': { light: 'rgb(53, 54, 56)', dark: '#abb2bf' },
  '--dsw-alias-label-document-preview': { light: 'rgb(97, 102, 107)', dark: '#969aa4' },
  '--dsw-alias-brand-primary': { light: 'rgb(15, 17, 21)', dark: 'var(--oa-accent-fill)' },
  '--dsw-alias-button-primary-hover': { light: 'rgb(67, 69, 74)', dark: 'var(--oa-accent-fill-hover)' },
  '--dsw-alias-button-primary-dimmed': { light: 'rgb(235, 238, 242)', dark: '#323842' },
  '--dsw-alias-label-primary-foreground': { light: 'rgb(255, 255, 255)', dark: 'var(--oa-fg-on-accent)' },
  '--dsw-alias-button-info-fill': { light: 'rgb(65, 118, 230)', dark: 'var(--oa-accent-fill)' },
  '--dsw-alias-button-info-hover': { light: 'rgb(122, 170, 255)', dark: 'var(--oa-accent-fill-hover)' },
  '--dsw-alias-link': { light: 'rgb(65, 118, 230)', dark: '#61afef' },
  '--dsw-alias-toast-action': { light: 'rgb(122, 170, 255)', dark: '#61afef' },
  '--dsw-alias-state-business-primary': { light: 'rgb(65, 118, 230)', dark: 'var(--oa-accent-fill)' },
  '--dsw-alias-trajectory-accent': { light: 'rgb(59, 130, 246)', dark: 'var(--oa-tone-primary)' },
  // Hover and pressed fills, and the ghost and floating buttons.
  '--dsw-alias-interactive-bg-hover': { light: 'rgba(38, 49, 72, 0.06)', dark: 'rgba(171, 178, 191, .08)' },
  '--dsw-alias-interactive-bg-active': { light: 'rgba(38, 49, 72, 0.1)', dark: 'rgba(171, 178, 191, .12)' },
  '--dsw-alias-interactive-bg-hover-solid': { light: 'rgb(241, 243, 245)', dark: '#323842' },
  '--dsw-alias-button-ghost-active-fill': { light: 'rgb(235, 238, 242)', dark: '#323842' },
  '--dsw-alias-button-ghost-active-border': { light: 'rgb(151, 157, 166)', dark: '#4b5362' },
  '--dsw-alias-button-ghost-active-hover': { light: 'rgb(233, 236, 242)', dark: '#404754' },
  '--dsw-alias-button-elevated-fill': { light: 'rgb(255, 255, 255)', dark: '#2f343e' },
  '--dsw-alias-button-floating-fill': { light: 'rgb(255, 255, 255)', dark: '#2f343e' },
  '--dsw-alias-button-floating-hover': { light: 'rgb(241, 243, 245)', dark: '#353b46' },
  // Status colors.
  '--dsw-alias-state-success-primary': { light: 'rgb(34, 197, 94)', dark: '#98c379' },
  '--dsw-alias-state-success-secondary': { light: 'rgb(78, 209, 126)', dark: '#98c379' },
  '--dsw-alias-state-error-primary': { light: 'rgb(236, 19, 19)', dark: '#e06c75' },
  '--dsw-alias-state-error-secondary': { light: 'rgb(242, 90, 90)', dark: '#e06c75' },
  '--dsw-alias-state-warn-primary': { light: 'rgb(245, 158, 11)', dark: '#d19a66' },
  '--dsw-alias-state-warn-secondary': { light: 'rgb(247, 173, 49)', dark: '#d19a66' },
  '--dsw-alias-state-warn-label': { light: 'rgb(221, 134, 41)', dark: '#d19a66' },
  '--dsw-alias-hovercard-state-error': { light: 'rgb(242, 90, 90)', dark: '#e06c75' },
  // Scrollbar thumbs.
  '--dsw-alias-scrollbar-bg-l1': { light: 'rgb(229, 229, 229)', dark: 'rgba(78, 86, 102, .55)' },
  '--dsw-alias-scrollbar-bg-l2': { light: 'rgb(229, 229, 229)', dark: 'rgba(78, 86, 102, .55)' },
  '--dsw-alias-scrollbar-hover-l1': { light: 'rgb(212, 212, 212)', dark: 'rgba(90, 99, 117, .85)' },
  '--dsw-alias-scrollbar-hover-l2': { light: 'rgb(212, 212, 212)', dark: 'rgba(90, 99, 117, .85)' },
  // Canvas: the dot grid shown while a card is moved or resized (演示页 30-卡片.css .canvas.arranging).
  '--oa-canvas-dot': { light: 'rgba(0, 0, 0, 0.08)', dark: 'rgba(171, 178, 191, .12)' },
  // A card's one-pixel edge: at rest, while it is focused, and while its state draws a line on it. The line under its
  // header, and the edge in the shown canvas's color where no line of light can run (a summary face, a tab being dragged).
  '--oa-card-ring': { light: '#dce0e7', dark: '#181a1f' },
  '--oa-card-ring-focused': { light: '#c3c9d3', dark: '#3a404b' },
  '--oa-card-ring-status': { light: '#d3d8e0', dark: '#343a45' },
  '--oa-card-head-line': { light: '#e4e7ec', dark: '#343a45' },
  '--oa-canvas-edge': { light: 'var(--oa-canvas-tone)', dark: 'color-mix(in srgb, var(--oa-canvas-tone) 55%, #282c34)' },
  '--oa-card-shadow': {
    light: '0 1px 2px rgba(0, 0, 0, 0.08), 0 10px 28px -10px rgba(0, 0, 0, 0.18)',
    dark: '0 2px 6px rgba(0, 0, 0, .18), 0 10px 24px -8px rgba(0, 0, 0, .38)',
  },
  // Snap guides while a card is moved (令牌.css --guide).
  '--oa-guide': { light: '#ef6aa3', dark: 'var(--oa-tone-secondary)' },
  // Merging a moved card into another as tabs (令牌.css --merge, --merge-bg): the target's ring, header and insert line.
  '--oa-merge': { light: '#5fb878', dark: 'var(--oa-tone-secondary)' },
  '--oa-merge-bg': { light: 'rgba(95, 184, 120, 0.14)', dark: 'rgba(86, 182, 194, .14)' },
  // The 1px divider and keycap outline (令牌.css --border). DSH's border tokens are 0.5px hairlines by rule;
  // openIdea draws these lines a full pixel wide.
  '--oa-border': { light: '#ebecf0', dark: '#3a404b' },
  // Popups floating on the canvas, a card's header strip, text fields and their edge.
  '--oa-border-popup': { light: '#d3d5db', dark: '#3a404b' },
  '--oa-shadow-popup': {
    light: '0 6px 20px rgba(0, 0, 0, 0.15), 0 0 0 0.5px rgba(0, 0, 0, 0.2)',
    dark: '0 6px 20px rgba(0, 0, 0, .45)',
  },
  // What lies beside a panel's content, as the settings' tree of pages, and the shade behind a panel over the canvas.
  '--oa-bg-side': { light: '#f7f8fa', dark: '#23272e' },
  // A strip or a button set into a surface, whatever color shines through it.
  '--oa-bg-recess': { light: 'rgba(0, 0, 0, .05)', dark: 'rgba(0, 0, 0, .18)' },
  // Behind words over a picture.
  '--oa-bg-badge': { light: 'rgba(255, 255, 255, .84)', dark: 'rgba(24, 27, 32, .78)' },
  '--oa-bg-scrim': { light: 'rgba(12, 14, 18, .32)', dark: 'rgba(12, 14, 18, .58)' },
  // Behind a question asked over a panel that has the scrim behind it already.
  '--oa-bg-question-scrim': { light: 'rgba(0, 0, 0, .4)', dark: 'rgba(0, 0, 0, .6)' },
  '--oa-card-strip': { light: 'var(--dsw-alias-bg-layer-1)', dark: '#282c34' },
  '--oa-composer-heading': { light: 'var(--dsw-alias-label-primary)', dark: '#e4e7ec' },
  '--oa-bg-field': { light: '#ffffff', dark: '#21252b' },
  '--oa-border-strong': { light: '#c9ccd6', dark: '#4b5362' },
  // The composer's queue, hint and quick-start surfaces: a little lighter than the card they lie on.
  '--oa-bg-elev': { light: '#f7f8fa', dark: '#2f343e' },
  '--oa-bg-group': { light: '#f7f8fa', dark: '#2d323b' },
  // The composer field's edge: a little lighter than a popup's, as the field lies on a card.
  '--oa-border-field': { light: 'var(--oa-border-popup)', dark: '#404754' },
  // The button of an answer that cannot be taken back.
  '--oa-danger-fill': { light: '#c9525c', dark: '#b8454f' },
  '--oa-danger-fill-hover': { light: '#b8454f', dark: '#c9525c' },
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
  '--oa-pinned-ring': { light: '#3574f0', dark: '#4b5362' },
  '--oa-card-shadow-focus': {
    light: '0 1px 2px rgba(0, 0, 0, 0.1), 0 18px 44px -14px rgba(0, 0, 0, 0.24)',
    dark: '0 4px 10px rgba(0, 0, 0, .22), 0 18px 40px -10px rgba(0, 0, 0, .52)',
  },
  // The shown tab's block on a card out of focus, and on the focused card.
  '--oa-tab-inactive-fill': { light: '#ebecf0', dark: '#2f343d' },
  '--oa-tab-inactive-stroke': { light: '#d3d5db', dark: '#434b59' },
  '--oa-tab-selected-fill': { light: '#dbe6fb', dark: '#303b53' },
  '--oa-tab-selected-stroke': { light: '#a9c1f3', dark: '#5072ad' },
  // A request waiting for the user takes the blue of the shown tab; orange is left to what must be read before allowing.
  '--dsw-specific-request-fill': { light: 'var(--oa-tab-selected-fill)', dark: 'var(--oa-tab-selected-fill)' },
  '--dsw-specific-request-stroke': { light: 'var(--oa-tab-selected-stroke)', dark: 'var(--oa-tab-selected-stroke)' },
  '--dsw-specific-request-label': { light: '#3b5f9e', dark: '#a9c3f2' },
  '--dsw-specific-request-dot': { light: '#3b6fde', dark: '#7aa7f5' },
  // The accent is one fixed blue (主人 12-21): the tone draws lines, checks and focus rings; the fill is pressed darker
  // than One Dark Pro's so that white words keep 4.5:1 on it. Guides, merges and running use the secondary tone.
  '--oa-tone-primary': { light: '#3b6fde', dark: '#528bff' },
  '--oa-accent-fill': { light: '#3b6fde', dark: '#396fe0' },
  // Behind something to do that is not the main thing to do; the words on it are a request's.
  '--oa-accent-soft': { light: 'rgba(59, 111, 222, .12)', dark: 'rgba(82, 139, 255, .15)' },
  '--oa-accent-soft-hover': { light: 'rgba(59, 111, 222, .2)', dark: 'rgba(82, 139, 255, .26)' },
  '--oa-accent-fill-hover': { light: '#2f62d0', dark: '#4a7ff0' },
  '--oa-fg-on-accent': { light: '#ffffff', dark: '#ffffff' },
  '--oa-tone-secondary': { light: '#3dd6c3', dark: '#56b6c2' },
  '--oa-guide-glow': { light: '0 0 6px rgba(61, 214, 195, .55)', dark: 'none' },
  '--oa-guide-fg': { light: '#101214', dark: '#101214' },
  '--oa-unread': { light: 'var(--oa-tone-primary)', dark: 'var(--oa-tone-primary)' },
  '--oa-status-running': { light: 'var(--oa-tone-secondary)', dark: 'var(--oa-tone-secondary)' },
  '--oa-action-text': { light: 'var(--oa-tone-primary)', dark: 'var(--oa-tone-primary)' },
  '--oa-focus-ring': { light: 'var(--oa-tone-primary)', dark: 'var(--oa-tone-primary)' },
  '--oa-attention': { light: '#d59637', dark: '#d19a66' },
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
    dark: '#282c34',
  },
  '--oa-card-rim': {
    light: 'inset 0 1px 0 rgba(255, 255, 255, .22), inset 0 0 0 1px rgba(255, 255, 255, .08), inset 0 -1px 0 rgba(0, 0, 0, .65)',
    dark: 'inset 0 1px 0 rgba(255, 255, 255, .05)',
  },
  '--oa-card-rim-focus': {
    light: 'inset 0 1px 0 rgba(208, 196, 255, .56), inset 0 0 0 1px rgba(155, 124, 255, .29), inset 0 -1px 0 rgba(0, 0, 0, .55)',
    dark: 'inset 0 1px 0 rgba(255, 255, 255, .05)',
  },
  // A dragged card keeps its edge in the canvas's color: its place tells it from the cards under it, not a glow.
  '--oa-card-shadow-drag': {
    light: '0 0 0 1px #9b7cff, 0 0 0 4px rgba(155, 124, 255, .18), 0 0 52px -4px rgba(155, 124, 255, .50), 0 2px 0 #111214, 0 12px 24px rgba(0, 0, 0, .45), 0 30px 48px -6px rgba(0, 0, 0, .55), 0 56px 72px -18px rgba(0, 0, 0, .70)',
    dark: '0 0 0 1px var(--oa-canvas-edge), 0 8px 18px rgba(0, 0, 0, .28), 0 30px 56px -14px rgba(0, 0, 0, .6)',
  },
  '--oa-card-shadow-pinned': {
    light: '0 0 0 1px rgba(155, 124, 255, .42), 0 1px 0 #111214, 0 3px 8px rgba(0, 0, 0, .32), 0 26px 56px -14px rgba(0, 0, 0, .76)',
    dark: '0 0 0 1px var(--oa-pinned-ring), 0 3px 8px rgba(0, 0, 0, .24), 0 18px 40px -12px rgba(0, 0, 0, .5)',
  },
  // What floats on the canvas in a card's material: the panels off the bars, the minimap (令牌.css --shadow-float).
  '--oa-shadow-float': {
    light: '0 0 0 1px rgba(0, 0, 0, .45), 0 1px 0 #111214, 0 2px 6px rgba(0, 0, 0, .30), 0 12px 24px -6px rgba(0, 0, 0, .50), 0 32px 64px -14px rgba(0, 0, 0, .72)',
    dark: '0 0 0 1px #181a1f, 0 6px 20px rgba(0, 0, 0, .35)',
  },
  '--oa-shadow-drag-chip': { light: '0 10px 26px rgba(0, 0, 0, .6)', dark: '0 10px 26px rgba(0, 0, 0, .6)' },
  '--oa-bg-ghost': { light: 'rgba(255, 255, 255, .018)', dark: 'rgba(171, 178, 191, .03)' },
  '--oa-scrim': { light: 'rgba(10, 11, 13, .35)', dark: 'rgba(10, 11, 13, .35)' },
  ...projectColorTokens(),
  // The glow of the shown canvas's color around the canvas button's icon (主人 12-21): how much of the color, and the
  // ellipse's radii. Its middle is the shell's --oa-canvas-icon-x (Bars.module.css).
  '--oa-canvas-glow-strength': { light: '18%', dark: '22%' },
  '--oa-canvas-glow-size': { light: '600px 300px', dark: '600px 300px' },
  // The edit and file diffs, and the JSON tree. The code in them has the one code theme's colors (ui-theme's code.css).
  '--dsw-alias-code-diff-added': { light: 'rgb(34 197 94 / 8%)', dark: 'rgba(140, 194, 101, .16)' },
  '--dsw-alias-code-diff-deleted': { light: 'rgb(236 19 19 / 8%)', dark: 'rgba(224, 85, 97, .16)' },
  '--dsw-alias-file-diff-added-bg': { light: 'rgb(230, 244, 231)', dark: '#364436' },
  '--dsw-alias-file-diff-added-gutter': { light: 'rgb(237, 247, 237)', dark: '#2d3a30' },
  '--dsw-alias-file-diff-added-marker': { light: 'rgb(1, 162, 65)', dark: '#8cc265' },
  '--dsw-alias-file-diff-deleted-bg': { light: 'rgb(252, 230, 226)', dark: '#472f36' },
  '--dsw-alias-file-diff-deleted-gutter': { light: 'rgb(253, 236, 233)', dark: '#3b2a30' },
  '--dsw-alias-file-diff-deleted-marker': { light: 'rgb(186, 39, 35)', dark: '#e05561' },
  '--dsw-alias-json-tree-hover': { light: 'rgb(60 64 67 / 4%)', dark: 'rgba(171, 178, 191, .06)' },
  '--dsw-alias-json-tree-icon': { light: '#5f6368', dark: '#7f848e' },
  '--dsw-alias-json-tree-keyword': { light: '#1c00cf', dark: '#c678dd' },
  '--dsw-alias-json-tree-number': { light: '#1c00cf', dark: '#d19a66' },
  '--dsw-alias-json-tree-property': { light: '#881391', dark: '#e06c75' },
  '--dsw-alias-json-tree-punctuation': { light: '#202124', dark: '#abb2bf' },
  '--dsw-alias-json-tree-string': { light: '#c41a16', dark: '#98c379' },
  // The parts of a chart, told apart by color-blind eyes in this order too, then the rest and what has no color of its own.
  '--oa-chart-1': { light: '#4593e0', dark: '#4593e0' },
  '--oa-chart-2': { light: '#d17f2e', dark: '#d17f2e' },
  '--oa-chart-3': { light: '#22a08a', dark: '#22a08a' },
  '--oa-chart-4': { light: '#b765d8', dark: '#b765d8' },
  '--oa-chart-5': { light: '#b39a2c', dark: '#b39a2c' },
  '--oa-chart-6': { light: '#e0637c', dark: '#e0637c' },
  '--oa-chart-7': { light: '#7f86ea', dark: '#7f86ea' },
  '--oa-chart-rest': { light: '#7d8492', dark: '#7d8492' },
  '--oa-chart-plain': { light: '#5b83c9', dark: '#5b83c9' },
  // How much was used on a day: nothing, then four levels.
  '--oa-heat-0': { light: '#3b424e', dark: '#3b424e' },
  '--oa-heat-1': { light: '#416a3f', dark: '#416a3f' },
  '--oa-heat-2': { light: '#5f9843', dark: '#5f9843' },
  '--oa-heat-3': { light: '#93c94a', dark: '#93c94a' },
  '--oa-heat-4': { light: '#dcf78a', dark: '#dcf78a' },
  // The terminal's sixteen ANSI colors.
  '--oa-ansi-black': { light: '#383a42', dark: '#3f4451' },
  '--oa-ansi-red': { light: '#ca1243', dark: '#e05561' },
  '--oa-ansi-green': { light: '#3f7d3a', dark: '#8cc265' },
  '--oa-ansi-yellow': { light: '#986801', dark: '#d18f52' },
  '--oa-ansi-blue': { light: '#3b6fde', dark: '#4aa5f0' },
  '--oa-ansi-magenta': { light: '#a626a4', dark: '#c162de' },
  '--oa-ansi-cyan': { light: '#0b7285', dark: '#42b3c2' },
  '--oa-ansi-white': { light: '#8b919b', dark: '#d7dae0' },
  '--oa-ansi-bright-black': { light: '#61666b', dark: '#4f5666' },
  '--oa-ansi-bright-red': { light: '#e45649', dark: '#ff616e' },
  '--oa-ansi-bright-green': { light: '#50a14f', dark: '#a5e075' },
  '--oa-ansi-bright-yellow': { light: '#b76b01', dark: '#f0a45d' },
  '--oa-ansi-bright-blue': { light: '#4078f2', dark: '#4dc4ff' },
  '--oa-ansi-bright-magenta': { light: '#b04fc4', dark: '#de73ff' },
  '--oa-ansi-bright-cyan': { light: '#0184bc', dark: '#4cd1e0' },
  '--oa-ansi-bright-white': { light: '#a0a1a7', dark: '#e6e6e6' },
  // Conversation surfaces DSH names on their own: the user's bubble, the composer, selectors, uploads and citations.
  '--dsw-specific-bubble': { light: 'rgb(237, 243, 254)', dark: '#323842' },
  '--dsw-specific-input-major': { light: 'rgb(255, 255, 255)', dark: '#21252b' },
  '--dsw-specific-menu': { light: 'var(--dsw-menu-surface-fill)', dark: '#21252b' },
  '--dsw-specific-selector': { light: 'rgb(249, 250, 251)', dark: '#323842' },
  '--dsw-specific-guide-hero': { light: 'rgb(229, 229, 229)', dark: '#3a404b' },
  '--dsw-specific-file-upload-track': { light: 'rgba(0, 0, 0, 0.08)', dark: 'rgba(171, 178, 191, .16)' },
  '--dsw-alias-markdown-citation': { light: 'rgb(235, 238, 242)', dark: '#323842' },
  '--dsw-alias-markdown-tag': { light: 'rgb(241, 243, 245)', dark: '#323842' },
  '--dsw-alias-label-deep-diving': { light: 'color-mix(in srgb, rgb(65, 118, 230) 70%, rgb(23, 37, 84))', dark: '#7f9fd6' },
  '--dsw-alias-label-deep-diving-shimmer': { light: 'color-mix(in srgb, rgb(65, 118, 230) 30%, rgb(23, 37, 84))', dark: '#9cc4f5' },
  // DSH's sidebar surfaces, which its panels and the settings' section list still draw with.
  '--dsw-specific-sidebar-fill': { light: 'rgb(249, 250, 251)', dark: '#282c34' },
  '--dsw-specific-sidebar-nav-item-active': { light: 'rgb(235, 238, 242)', dark: '#323842' },
  '--dsw-specific-sidebar-nav-item-active-accent': { light: 'rgb(228, 237, 253)', dark: '#323842' },
  '--dsw-specific-sidebar-tint': {
    light: 'color-mix(in srgb, color-mix(in srgb, var(--dsw-specific-sidebar-fill) 97%, rgb(122 155 240)) 40%, transparent)',
    dark: 'transparent',
  },
  '--dsw-specific-sidebar-wash-top': { light: 'rgb(122 155 240 / 0.1)', dark: 'transparent' },
  '--dsw-specific-sidebar-wash-bottom': { light: 'rgb(143 137 184 / 0.09)', dark: 'transparent' },
  '--dsw-specific-sidebar-glass-fill': { light: 'rgb(255 255 255 / 0.55)', dark: 'rgba(171, 178, 191, .1)' },
  '--dsw-specific-sidebar-glass-hover': { light: 'rgb(255 255 255 / 0.3)', dark: 'rgba(171, 178, 191, .16)' },
  '--dsw-specific-sidebar-glass-collapsed-fill': { light: 'transparent', dark: 'rgba(171, 178, 191, .1)' },
  '--dsw-specific-sidebar-glass-collapsed-hover': { light: 'var(--dsw-alias-interactive-bg-hover)', dark: 'rgba(171, 178, 191, .16)' },
  // Charts, illustrations and the remaining fills DSH's parts draw with.
  '--dsw-alias-bg-document-selection': { light: 'color-mix(in srgb, rgb(59, 130, 246) 40%, transparent)', dark: 'rgba(82, 139, 255, .35)' },
  '--dsw-alias-bg-mask-drop': { light: 'rgba(255, 255, 255, 0.7)', dark: 'rgba(33, 37, 43, .7)' },
  '--dsw-alias-bg-skeleton': { light: 'rgba(0, 0, 0, 0.04)', dark: 'rgba(171, 178, 191, .1)' },
  '--dsw-alias-brand-primary-new-colorprimary-new-color': { light: 'rgb(65, 118, 230)', dark: '#528bff' },
  '--dsw-alias-brand-text': { light: 'rgb(15, 17, 21)', dark: '#c7ccd6' },
  '--dsw-alias-button-contrast-fill': { light: 'rgb(97, 102, 107)', dark: '#c7ccd6' },
  '--dsw-alias-state-business-tertiary': { light: 'rgb(228, 237, 253)', dark: '#303b53' },
  '--dsw-alias-button-tool-bar-fill': { light: 'rgba(84, 85, 87, 0.5)', dark: 'rgba(58, 64, 75, .7)' },
  '--dsw-alias-button-tool-bar-hover': { light: 'rgba(84, 85, 87, 0.6)', dark: 'rgba(75, 83, 98, .8)' },
  '--dsw-alias-card-tile-fill': { light: 'color-mix(in srgb, rgb(255, 255, 255) 50%, transparent)', dark: 'rgba(171, 178, 191, .06)' },
  '--dsw-alias-chart-messages': { light: 'rgb(77, 147, 248)', dark: '#61afef' },
  '--dsw-alias-chart-system': { light: 'rgb(173, 178, 184)', dark: '#7f848e' },
  '--dsw-alias-chart-tools': { light: 'rgb(167, 139, 250)', dark: '#c678dd' },
  '--dsw-alias-illustration-backing': { light: 'rgb(202, 210, 219)', dark: '#3a404b' },
  '--dsw-alias-illustration-surface': { light: 'rgb(237, 240, 244)', dark: '#4b5362' },
  '--dsw-alias-illustration-detail': { light: 'rgb(202, 210, 219)', dark: '#4b5362' },
  '--dsw-alias-interactive-bg-hover-accent': { light: 'rgba(38, 49, 72, 0.14)', dark: 'rgba(171, 178, 191, .2)' },
  '--dsw-alias-interactive-bg-hover-danger': { light: 'rgba(236, 19, 19, 0.05)', dark: 'rgba(224, 108, 117, .16)' },
  '--dsw-alias-label-primary-inverted': { light: 'rgb(255, 255, 255)', dark: '#282c34' },
  '--dsw-alias-state-idle-primary': { light: 'rgb(212, 212, 212)', dark: '#5c6370' },
  '--dsw-alias-state-success-tertiary': { light: 'rgb(230, 250, 237)', dark: 'color-mix(in srgb, #98c379 14%, #282c34)' },
  '--dsw-alias-state-warn-tertiary': { light: 'rgb(254, 245, 231)', dark: 'color-mix(in srgb, #d19a66 14%, #282c34)' },
  '--dsw-alias-switch-thumb': { light: 'rgb(255, 255, 255)', dark: '#c7ccd6' },
  '--dsw-alias-toast-label': { light: 'rgb(255, 255, 255)', dark: '#c7ccd6' },
  // Every plugin picks its colour, and its cards their outgoing link colours, from the same palette.
  ...paletteTokens(),
  // Badges, notices, search hits and the shell's own parts (S11, S12): counts, neutral badges, the notice row, its
  // amber variant, separators and switches.
  '--oa-fg-on-tone': { light: '#ffffff', dark: '#ffffff' },
  '--oa-badge-bg': { light: '#33353b', dark: '#3a404b' },
  '--oa-badge-fg': { light: '#dfe1e5', dark: '#c7ccd6' },
  '--oa-badge-bg-hover': { light: '#3a3c44', dark: '#404754' },
  // The zoom chip's faint fill, the lighter one under the pointer, and the strongest while its menu is open
  // (S11 1.2 丁, 主人 12-19, 12-21).
  '--oa-zoom-pill-bg': { light: 'rgba(38, 49, 72, 0.06)', dark: 'rgba(171, 178, 191, .08)' },
  '--oa-zoom-pill-bg-hover': { light: 'rgba(38, 49, 72, 0.11)', dark: 'rgba(171, 178, 191, .15)' },
  '--oa-zoom-pill-bg-open': { light: 'rgba(38, 49, 72, 0.14)', dark: 'rgba(171, 178, 191, .18)' },
  '--oa-notice-tail': { light: '#24252a', dark: '#282c34' },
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
  '--oa-bg-list-match': { light: '#ba9752', dark: 'rgba(209, 154, 102, .32)' },
  '--oa-fg-list-match': { light: '#191a1c', dark: '#e5c07b' },
  '--oa-separator': { light: '#3a3c41', dark: '#3a404b' },
  '--oa-fg-on-attention': { light: '#1d1405', dark: '#1d1405' },
  '--oa-attention-fg': { light: '#f0c477', dark: '#e5c07b' },
  '--oa-fg-on-selected-muted': { light: '#c8bdff', dark: '#969aa4' },
  // A card's state (S7 cards.css): the ground of a grey chip and of a badge, the read-only strip at a card's foot, and
  // the words of a primary way out on the selected-tab ground.
  '--oa-status-quiet-bg': { light: '#2a2b30', dark: '#323842' },
  '--oa-status-strip-bg': { light: '#1d1e21', dark: '#23272e' },
  '--oa-fg-on-selected': { light: '#ddd3ff', dark: '#d7dae0' },
  // The icons of a card header's buttons and of other toolbars (令牌.css --fg-icon).
  '--oa-fg-icon': { light: '#3c3e44', dark: '#abb2bf' },
  '--oa-switch-knob-off': { light: '#9a9da4', dark: '#9a9da4' },
  '--oa-shadow-dialog': {
    light: '0 10px 24px rgba(0, 0, 0, .35), 0 24px 72px rgba(0, 0, 0, .45)',
    dark: '0 10px 24px rgba(0, 0, 0, .35), 0 24px 72px rgba(0, 0, 0, .45)',
  },
}
