import { pluginStyles } from './plugin-styles.ts'
import { surfaces } from './surfaces.ts'
import { popupStyle, settingsStyle, theme } from '@openatelier/frontend-ui-base'

/** V2 Web has no native window controls. The canvas selector starts at the browser inset. */
export const shellStyles = theme + popupStyle + settingsStyle + `
@font-face {font-family:'Inter Var';src:url(/fonts/inter-latin-wght-normal.woff2);font-weight:100 900;font-display:swap}
@font-face {font-family:'JetBrains Mono Var';src:url(/fonts/jetbrains-mono-latin-wght-normal.woff2);font-weight:100 800;font-display:swap}
:root {
  color-scheme:dark; --oa-shell-font-size:13px; --oa-shell-font-delta:0px;
  --v-icon:var(--oa-fg-icon); --v-bar-icon:color-mix(in srgb,var(--v-icon) 78%,transparent);
  --v-canvas-button-radius:8px;
  --v-canvas-button-fill:color-mix(in srgb,var(--oa-alias-label-on-color) 5.5%,transparent);
  --v-canvas-button-line:color-mix(in srgb,var(--oa-alias-label-on-color) 4%,transparent);
  --v-canvas-button-text:var(--oa-alias-label-primary); --v-canvas-button-arrow:var(--oa-alias-label-tertiary);
  --v-hover:var(--oa-alias-interactive-bg-hover); --v-hover-strong:var(--oa-alias-interactive-bg-active);
  --oa-bar-bottom:40px;
}
.oa-plugin-body {display:flex;flex-direction:column;padding:12px;gap:10px;overflow:auto}
.oa-plugin-body output {white-space:pre-wrap;overflow-wrap:anywhere}
.oa-popup[data-oa-modal="oa:app.dialog"] {inset:50% auto auto 50%;transform:translate(-50%,-50%)}
body {margin:0;overflow:hidden;color:var(--oa-alias-label-primary);background:var(--oa-alias-bg-base);
  font:13px/1.5 var(--oa-font-family-text);-webkit-font-smoothing:antialiased;}
* {box-sizing:border-box}
[hidden] {display:none!important}
:where(button,input) {font:inherit;color:inherit}
:where(button) {border:0;padding:0;background:none;cursor:pointer}
:where(button:disabled) {cursor:default;opacity:.45}
:where(button:focus-visible) {outline:2px solid var(--oa-focus-ring);outline-offset:1px}
:where(svg) {flex:none}
@property --oa-canvas-color {syntax:"<color>";inherits:true;initial-value:transparent}
.oa-window {position:fixed;inset:0;overflow:clip;user-select:none;transition:--oa-canvas-color 220ms var(--oa-ease);
  background:radial-gradient(var(--oa-canvas-glow-size) at var(--oa-canvas-icon-x) 0,
    color-mix(in srgb,var(--oa-canvas-color) var(--oa-canvas-glow-strength),transparent),transparent) var(--oa-alias-bg-base)}
.oa-stage {position:absolute;inset:var(--oa-clip-top) var(--oa-clip-right) var(--oa-clip-bottom) var(--oa-clip-left);
  isolation:isolate;overflow:clip;}
.oa-bars {display:contents}
.oa-dots {display:flex;gap:5px}
.oa-dots i {width:6px;height:6px;border-radius:50%;background:currentColor;animation:oa-pulse 1.1s infinite alternate}
.oa-dots i:nth-child(2) {animation-delay:.2s}
.oa-dots i:nth-child(3) {animation-delay:.4s}
@keyframes oa-pulse {from{opacity:.25}to{opacity:1}}
.oa-loading {position:absolute;inset:0;display:grid;place-content:center;justify-items:center;gap:12px;color:#969aa4}
.oa-retry {border-radius:6px;color:white;background:var(--oa-accent-fill);padding:6px 12px}
.oa-disconnect {position:fixed;z-index:9400;top:6px;left:50%;transform:translateX(-50%);border-radius:8px;
  padding:5px 10px;background:var(--oa-notice-bg-attention);color:var(--oa-attention-fg);display:flex;align-items:center;gap:10px}
.oa-disconnect button {color:var(--oa-tone-primary)}
.oa-swatch {display:grid;flex:none;place-items:center;width:var(--side);height:var(--side);border-radius:var(--radius);
  color:var(--oa-alias-label-on-color);background:linear-gradient(135deg,color-mix(in srgb,var(--oa-square-color) 85%,
  var(--oa-alias-label-on-color)),var(--oa-square-color))}
.oa-popup {position:fixed;z-index:9800;outline:none;max-width:calc(100vw - 16px);max-height:calc(100dvh - 16px)}
.oa-popup * {scrollbar-width:thin;scrollbar-color:#4b5362 transparent}
.oa-window .oa-cv-menu {max-height:calc(100dvh - 48px);border-radius:8px;background:var(--oa-menu-surface-fill)}
.oa-window .oa-cv-list,.oa-window .oa-notice-list,.oa-window .oa-find-results {overflow-y:auto}
.oa-window .oa-cv-name {overflow:hidden;text-overflow:ellipsis;max-width:min(220px,35vw)}
.oa-window .oa-find-panel {max-height:min(560px,100dvh - 76px);z-index:9800}
.oa-window .oa-bar-topRow {z-index:30}
.oa-panel {background:var(--oa-card-head-bg);border-radius:10px;box-shadow:var(--oa-shadow-float);width:392px;
  overflow:hidden;display:flex;flex-direction:column}
.oa-panel > header {display:flex;align-items:center;gap:10px;height:38px;flex:none;padding:0 12px;border-bottom:1px solid var(--oa-border)}
.oa-panel > header button:last-child {display:grid;place-items:center}
.oa-row {display:flex;align-items:center;gap:8px;padding:6px 10px;width:100%;text-align:left;border-radius:5px;min-height:28px}
.oa-row:is(:hover,:focus-visible) {background:var(--oa-alias-menu-hover)}
.oa-row small {margin-left:auto;color:#969aa4}
.oa-notice-dndSwitch {display:flex;align-items:center;padding:2px;background:var(--oa-border-strong);border-radius:10px}
.oa-notice-dndSwitch[aria-checked=true] {background:var(--oa-tone-primary)}
.oa-notice-dndSwitch > span {background:white;border-radius:100%;display:block;transition:transform .12s}
.oa-notice-center {min-height:min(280px,80vh)}
.oa-muted {padding:16px;text-align:center;color:#969aa4}
.oa-window .oa-settings-layer {max-width:100vw;max-height:100dvh}
.oa-design-mode {display:flex;align-items:center;gap:12px;padding:14px;border-radius:10px;background:var(--oa-bg-group)}
.oa-design-mode select,.oa-design-design .oa-choice {border:1px solid var(--oa-border-field);padding:5px 8px;
  color:var(--oa-alias-label-primary);font:inherit;border-radius:6px;background:var(--oa-bg-elev)}
.oa-design-heading {display:flex;align-items:center;min-height:44px;gap:10px}
.oa-design-heading strong {font-size:14px;font-weight:600}
.oa-design-heading small,.oa-design-mode small {font-size:11.5px;color:var(--oa-alias-label-secondary)}
.oa-design-design .oa-editor-editor {flex:1}
.oa-fill {flex:1}
.oa-editor-list h4 {font-weight:500;margin:8px 0;color:var(--oa-alias-label-secondary)}
.oa-window .oa-settings-panel .oa-design-row {padding:5px 10px}
.oa-window .oa-settings-panel .oa-editor-tile {padding:7px 1px 5px;text-align:center}
.oa-window .oa-settings-panel button.oa-design-row[aria-current=true] {background:var(--oa-alias-bg-overlay)}
.oa-window .oa-settings-panel .oa-settings-back {display:flex;align-items:center;gap:8px}
.oa-window .oa-settings-content {overflow:auto}
@media(max-width:920px){.oa-window .oa-settings-panel {width:calc(100vw - 24px)}
  .oa-window .oa-design-page {grid-template-columns:minmax(104px,25%) minmax(365px,1fr)}}
.oa-find-row, .oa-cv-action {text-align:left;width:100%}
.oa-chip {display:flex;align-items:center;gap:6px;min-width:0}
.oa-no-overflow {white-space:nowrap;text-overflow:ellipsis;overflow:hidden;min-width:0}
.oa-menu .oa-zoom-step {width:28px;display:grid;place-content:center}
.oa-window .oa-bar-lifted {pointer-events:none;z-index:9980;position:fixed}
.oa-window .oa-bar-dropFrame {pointer-events:none;z-index:9970}
@media(prefers-reduced-motion:reduce){.oa-window,.oa-window * {animation-duration:1ms!important;transition:none!important}}
` + surfaces + pluginStyles
