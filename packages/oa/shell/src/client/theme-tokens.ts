/** OpenAtelier supplies the dark canvas colors and the default stacks behind user font choices. */
import type { ThemeTokenOverrides } from '@deepseek-ai/dsh-client-ui-theme/client'

/** Override-layer source; one layer per source, so re-registering replaces it. */
export const THEME_SOURCE = '@openatelier/shell'

/** Theme colors, typography and canvas-specific tokens. */
export const OPENATELIER_THEME_TOKENS: ThemeTokenOverrides = {
  '--dsh-font-family-text-default': {
    light: "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'Helvetica Neue', Helvetica, Arial, sans-serif",
    dark: "'Inter Var', Inter, 'PingFang SC', -apple-system, BlinkMacSystemFont, 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif",
  },
  '--dsh-font-family-code-default': {
    light: "'SF Mono', 'JetBrains Mono', 'Fira Code', Consolas, 'Liberation Mono', Menlo, Courier, 'PingFang SC', 'Microsoft YaHei'",
    dark: "'JetBrains Mono Var', 'JetBrains Mono', 'PingFang SC', ui-monospace, Menlo, monospace",
  },
  '--oa-shell-font-size': { light: '13px', dark: '13px' },
  // Surfaces: canvas, card, popup and the raised fills on them (令牌.css --bg-canvas, --bg-card, --bg-popup, --bg-bubble).
  '--dsw-alias-bg-base': { light: 'rgb(255, 255, 255)', dark: '#131416' },
  '--dsw-alias-bg-document-preview': { light: 'rgb(235, 238, 242)', dark: '#131416' },
  '--dsw-alias-bg-layer-1': { light: 'rgb(255, 255, 255)', dark: '#1e1f22' },
  '--dsw-alias-bg-layer-2': { light: 'rgb(255, 255, 255)', dark: '#26282c' },
  '--dsw-alias-bg-layer-3': { light: 'rgb(255, 255, 255)', dark: '#2b2d30' },
  '--dsw-alias-bg-module-platform': { light: 'rgb(245, 246, 247)', dark: '#2b2d30' },
  '--dsw-alias-bg-overlay': { light: 'rgb(233, 236, 242)', dark: '#393b40' },
  '--dsw-alias-bg-multi-select': { light: 'rgb(245, 246, 247)', dark: '#2a4371' },
  '--dsw-alias-hovercard-bg': { light: 'rgb(44, 44, 46)', dark: '#26282c' },
  '--dsw-alias-card-fill': { light: 'rgb(250, 250, 250)', dark: '#2b2d30' },
  '--dsw-alias-card-fill-hover': { light: 'rgb(245, 245, 245)', dark: '#33353b' },
  '--dsw-alias-tooltip-bg': { light: 'rgb(44, 44, 46)', dark: '#2b2d30' },
  '--dsw-alias-toast-bg': { light: 'rgb(53, 54, 56)', dark: '#2b2d30' },
  '--dsw-alias-menu-group-header-fill': { light: 'rgba(248, 249, 250, 0.94)', dark: 'rgba(38, 40, 44, 0.94)' },
  '--dsw-alias-illustration-background': { light: 'rgb(245, 247, 250)', dark: '#26282c' },
  '--dsw-alias-markdown-code-block': { light: 'rgb(249, 250, 251)', dark: '#191a1c' },
  '--dsw-alias-markdown-code-block-banner': { light: 'rgb(249, 250, 251)', dark: '#212326' },
  '--dsw-alias-markdown-inline-code': { light: 'rgb(250, 250, 250)', dark: '#2b2d30' },
  '--dsw-alias-markdown-code-segment-selected': { light: 'rgb(255, 255, 255)', dark: '#2b2d30' },
  '--dsw-alias-markdown-code-segment-unselected': { light: 'rgb(241, 243, 245)', dark: '#191a1c' },
  // Hairlines and the selected outline (--card-ring, --border-strong, --card-ring-focus).
  '--dsw-alias-border-l1': { light: 'rgba(0, 0, 0, 0.04)', dark: 'rgba(255, 255, 255, 0.075)' },
  '--dsw-alias-border-l2-darkmode-thin': { light: 'rgba(0, 0, 0, 0.1)', dark: 'rgba(255, 255, 255, 0.075)' },
  '--dsw-alias-border-selected': { light: 'rgb(173, 178, 184)', dark: 'rgba(84, 138, 247, 0.7)' },
  '--dsw-alias-appearance-selected-fill': { light: 'var(--dsw-alias-button-ghost-active-fill)', dark: '#233558' },
  '--dsw-alias-appearance-selected-border': { light: 'rgb(97, 102, 107)', dark: '#2e4d89' },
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
  // Accent blue for primary actions and links, white text on it (--accent, --accent-hover, --link, --fg-on-accent).
  '--dsw-alias-brand-primary': { light: 'rgb(15, 17, 21)', dark: '#3871e1' },
  '--dsw-alias-button-primary-hover': { light: 'rgb(67, 69, 74)', dark: '#4a7fe6' },
  '--dsw-alias-button-primary-dimmed': { light: 'rgb(235, 238, 242)', dark: '#2b2d30' },
  '--dsw-alias-label-primary-foreground': { light: 'rgb(255, 255, 255)', dark: '#ffffff' },
  '--dsw-alias-button-info-fill': { light: 'rgb(65, 118, 230)', dark: '#3871e1' },
  '--dsw-alias-button-info-hover': { light: 'rgb(122, 170, 255)', dark: '#4a7fe6' },
  '--dsw-alias-link': { light: 'rgb(65, 118, 230)', dark: '#71a1fe' },
  '--dsw-alias-toast-action': { light: 'rgb(122, 170, 255)', dark: '#71a1fe' },
  '--dsw-alias-state-business-primary': { light: 'rgb(65, 118, 230)', dark: '#3871e1' },
  '--dsw-alias-trajectory-accent': { light: 'rgb(59, 130, 246)', dark: '#548af7' },
  // Hover and pressed fills (--bg-hover, --bg-pressed) and the ghost and floating buttons.
  '--dsw-alias-interactive-bg-hover': { light: 'rgba(38, 49, 72, 0.06)', dark: 'rgba(255, 255, 255, 0.07)' },
  '--dsw-alias-interactive-bg-active': { light: 'rgba(38, 49, 72, 0.1)', dark: 'rgba(255, 255, 255, 0.12)' },
  '--dsw-alias-interactive-bg-hover-solid': { light: 'rgb(241, 243, 245)', dark: '#2b2d30' },
  '--dsw-alias-button-ghost-active-fill': { light: 'rgb(235, 238, 242)', dark: '#33353b' },
  '--dsw-alias-button-ghost-active-border': { light: 'rgb(151, 157, 166)', dark: '#40434a' },
  '--dsw-alias-button-ghost-active-hover': { light: 'rgb(233, 236, 242)', dark: '#393b40' },
  '--dsw-alias-button-elevated-fill': { light: 'rgb(255, 255, 255)', dark: '#2b2d30' },
  '--dsw-alias-button-floating-fill': { light: 'rgb(255, 255, 255)', dark: '#26282c' },
  '--dsw-alias-button-floating-hover': { light: 'rgb(241, 243, 245)', dark: '#2b2d30' },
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
  '--oa-canvas-dot': { light: 'rgba(0, 0, 0, 0.08)', dark: 'rgba(255, 255, 255, 0.13)' },
  '--oa-card-shadow': {
    light: '0 1px 2px rgba(0, 0, 0, 0.08), 0 10px 28px -10px rgba(0, 0, 0, 0.18)',
    dark: '0 1px 2px rgba(0, 0, 0, 0.45), 0 10px 28px -10px rgba(0, 0, 0, 0.7)',
  },
  // Snap guides while a card is moved (令牌.css --guide).
  '--oa-guide': { light: '#ef6aa3', dark: '#ef6aa3' },
  // Merging a moved card into another as tabs (令牌.css --merge, --merge-bg): the target's ring, header and insert line.
  '--oa-merge': { light: '#5fb878', dark: '#5fb878' },
  '--oa-merge-bg': { light: 'rgba(95, 184, 120, 0.14)', dark: 'rgba(95, 184, 120, 0.14)' },
  // The 1px divider and keycap outline (令牌.css --border). DSH's border tokens are 0.5px hairlines by rule;
  // openIdea draws these lines a full pixel wide.
  '--oa-border': { light: '#ebecf0', dark: '#2b2d30' },
  // Popups floating on the canvas (令牌.css --border-popup, --shadow-popup), text fields in them (--bg-field,
  // --border-strong), the unread dot (--link-line) and the folder icon's fill (expui nodes/folder_dark).
  '--oa-border-popup': { light: '#d3d5db', dark: '#393b40' },
  '--oa-shadow-popup': {
    light: '0 6px 20px rgba(0, 0, 0, 0.15), 0 0 0 0.5px rgba(0, 0, 0, 0.2)',
    dark: '0 6px 20px rgba(0, 0, 0, 0.45), 0 0 0 0.5px rgba(0, 0, 0, 0.6)',
  },
  '--oa-bg-field': { light: '#ffffff', dark: '#191a1c' },
  '--oa-border-strong': { light: '#c9ccd6', dark: '#40434a' },
  '--oa-link-line': { light: '#3574f0', dark: '#5b8ff9' },
  '--oa-folder-fill': { light: '#ebecf0', dark: '#43454a' },
  // The shade under a maximized card (演示页 30-卡片.css .maxlayer::before).
  '--oa-maximized-shade': { light: 'rgba(0, 0, 0, 0.2)', dark: 'rgba(10, 11, 13, 0.55)' },
  '--oa-card-shadow-focus': {
    light: '0 1px 2px rgba(0, 0, 0, 0.1), 0 18px 44px -14px rgba(0, 0, 0, 0.24)',
    dark: '0 1px 2px rgba(0, 0, 0, 0.5), 0 18px 44px -14px rgba(0, 0, 0, 0.85)',
  },
  '--oa-tab-inactive-fill': { light: '#ebecf0', dark: '#2b2d30' },
  '--oa-tab-inactive-stroke': { light: '#d3d5db', dark: '#40434a' },
  '--oa-tab-selected-fill': { light: '#dbe6fb', dark: '#233558' },
  '--oa-tab-selected-stroke': { light: '#a9c1f3', dark: '#2e4d89' },
}
