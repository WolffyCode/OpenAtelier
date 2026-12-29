/** V2 bar, canvas menu, naming, zoom, search, bell and notification center styles scoped to the OA shell. */
export const surfaces = `
html {
  --oa-top-row-start: 84px;
  --oa-canvas-icon-x: calc(var(--oa-top-row-start) + 14px);
}
html[data-fullscreen] {
  --oa-top-row-start: 8px;
}
.oa-bar-topRow,
.oa-bar-bar {
  --bar-end: calc(var(--oa-bar-column) - var(--oa-bar-button) / 2);
  position: absolute;
  box-sizing: border-box;
  z-index: 1;
  display: flex;
  font-size: var(--oa-shell-font-size);
}
.oa-bar-windowDrag {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 40px;
  pointer-events: none;
}
html[data-fullscreen] .oa-bar-windowDrag {
  display: none;
}
.oa-bar-topRow {
  top: 0;
  left: var(--oa-top-row-start);
  right: var(--bar-end);
  height: calc(2 * var(--oa-bar-row));
  align-items: center;
  transition: left 160ms var(--oa-ease);
}
html[data-fullscreen] .oa-bar-topRow { left: var(--bar-end); }
@media (prefers-reduced-motion: reduce) {
  .oa-bar-topRow { transition: none; }
}
@media (prefers-reduced-motion: no-preference) {
  .oa-bars[data-returning] > * { animation: oa-bars-return 240ms var(--oa-ease); }
}
@keyframes oa-bars-return { from { opacity: 0; } }
.oa-bar-bar.oa-bar-bottom {
  left: var(--bar-end);
  right: var(--bar-end);
  bottom: 0;
  height: calc(2 * var(--oa-bar-row));
  align-items: center;
}
.oa-bar-bar.oa-bar-left,
.oa-bar-bar.oa-bar-right {
  top: calc(2 * var(--oa-bar-row));
  bottom: var(--oa-bar-bottom);
  width: calc(2 * var(--oa-bar-column));
  flex-direction: column;
  align-items: center;
  padding-bottom: max(0px, var(--oa-bar-gap) - var(--oa-bar-bottom));
}
.oa-bar-left,
.oa-bar-right {
  --oa-bar-button: var(--oa-bar-side-button);
}
.oa-bar-bar.oa-bar-left { left: 0; }
.oa-bar-bar.oa-bar-right { right: 0; }
.oa-bar-segment {
  display: flex;
  align-items: center;
  gap: var(--oa-bar-gap);
}
.oa-bar-end { margin-left: auto; }
.oa-bar-bar [data-oa-bar-icon-button],
.oa-bar-topRow [data-oa-bar-icon-button] {
  position: relative;
  box-sizing: border-box;
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: var(--oa-bar-button);
  height: var(--oa-bar-button);
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--v-bar-icon);
  cursor: pointer;
}
.oa-bar-bar [data-oa-bar-icon-button]:active,
.oa-bar-bar [data-oa-bar-icon-button][aria-pressed='true'],
.oa-bar-topRow [data-oa-bar-icon-button]:active,
.oa-bar-topRow [data-oa-bar-icon-button][aria-pressed='true'] {
  background: var(--oa-alias-interactive-bg-active);
}
.oa-bar-bar [data-oa-bar-icon-button][aria-pressed='true'],
.oa-bar-topRow [data-oa-bar-icon-button][aria-pressed='true'] {
  box-shadow: inset 0 0 0 1px var(--oa-tone-primary);
}
@media (hover: hover) {
  .oa-bar-bar [data-oa-bar-icon-button]:not([aria-pressed='true']):hover,
  .oa-bar-topRow [data-oa-bar-icon-button]:not([aria-pressed='true']):hover {
    background: var(--oa-alias-interactive-bg-hover);
  }
}
.oa-bar-bar.oa-bar-left .oa-bar-segment,
.oa-bar-bar.oa-bar-right .oa-bar-segment {
  display: grid;
  grid-auto-rows: minmax(var(--oa-bar-button), auto);
  justify-items: center;
}
.oa-bar-bar.oa-bar-left .oa-bar-end,
.oa-bar-bar.oa-bar-right .oa-bar-end {
  margin-left: 0;
  margin-top: auto;
}
.oa-bar-divider {
  width: 1px;
  height: 16px;
  flex: none;
  margin: 0 2px;
  background: var(--oa-separator);
}
.oa-bar-overflow {
  box-sizing: border-box;
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: var(--oa-bar-button);
  height: var(--oa-bar-button);
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--v-bar-icon);
  font-family: inherit;
  font-weight: 600;
  font-size: calc(11px + var(--oa-shell-font-delta));
  cursor: pointer;
}
@media (hover: hover) {
  .oa-bar-overflow:hover { background: var(--oa-alias-interactive-bg-hover); }
}
.oa-bar-overflow:active { background: var(--oa-alias-interactive-bg-active); }
.oa-bar-unit { display: contents; }
.oa-bar-unit[data-oa-lifted] button { opacity: 0.25; }
.oa-bar-dragLayer {
  position: fixed;
  inset: 0;
  z-index: 3;
  pointer-events: none;
}
.oa-bar-lifted {
  position: absolute;
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border-radius: 8px;
  background: var(--oa-card-head-bg);
  box-shadow: 0 0 0 1px var(--oa-tone-primary), 0 10px 24px rgba(0, 0, 0, 0.6);
  color: var(--oa-alias-menu-icon);
  transform: translate(-50%, -50%) rotate(-4deg);
}
.oa-bar-insertion {
  position: absolute;
  border-radius: 1px;
  background: var(--oa-tone-primary);
  box-shadow: 0 0 8px var(--oa-tone-primary);
}
.oa-bar-insertion[data-edge='cross'] {
  width: 2px;
  height: 22px;
  transform: translate(-50%, -50%);
}
.oa-bar-insertion[data-edge='side'] {
  width: 22px;
  height: 2px;
  transform: translate(-50%, -50%);
}
.oa-bar-dropFrame {
  position: absolute;
  display: grid;
  place-items: center;
  box-sizing: border-box;
  border: 1.5px dashed color-mix(in srgb, var(--oa-alias-label-primary) 22%, transparent);
  border-radius: 10px;
  background: color-mix(in srgb, var(--oa-alias-label-primary) 2.5%, transparent);
  color: var(--oa-alias-label-tertiary);
  font-size: calc(11.5px + var(--oa-shell-font-delta));
  white-space: nowrap;
}
.oa-bar-dropFrame[data-oa-drop-frame='left'],
.oa-bar-dropFrame[data-oa-drop-frame='right'] {
  top: calc(2 * var(--oa-bar-row) + 4px);
  bottom: 4px;
  width: calc(2 * var(--oa-bar-column) - 8px);
}
.oa-bar-dropFrame[data-oa-drop-frame='left'] { left: 4px; }
.oa-bar-dropFrame[data-oa-drop-frame='right'] { right: 4px; }
.oa-bar-dropFrame[data-oa-drop-frame='left'] > span,
.oa-bar-dropFrame[data-oa-drop-frame='right'] > span {
  writing-mode: vertical-rl;
  letter-spacing: 2px;
}
.oa-bar-dropFrame[data-oa-drop-frame='bottom'] {
  left: 4px;
  right: 4px;
  bottom: 4px;
  height: calc(2 * var(--oa-bar-row) - 8px);
}
.oa-bar-dropFrame[data-on] {
  border-color: var(--oa-tone-primary);
  background: color-mix(in srgb, var(--oa-tone-primary) 10%, transparent);
  box-shadow: 0 0 18px -4px color-mix(in srgb, var(--oa-tone-primary) 60%, transparent);
  color: var(--oa-fg-on-selected-muted);
}
.oa-bar-bar[data-oa-hidden],
.oa-bar-topRow[data-oa-hidden] .oa-bar-unit,
.oa-bar-topRow[data-oa-hidden] [data-oa-bar-divider],
.oa-bar-topRow[data-oa-hidden] [data-oa-bar-overflow],
.oa-bar-topRow[data-oa-aside] {
  visibility: hidden;
}
[data-oa-hidden] [data-oa-bar-shown-while-hidden] {
  visibility: visible;
}
.oa-bar-offline {
  display: inline-flex;
  flex: none;
}
.oa-bar-offlineInside {
  display: inline-flex;
  opacity: 0.4;
}
.oa-bar-canvasPlaceholder {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 7px;
  height: var(--oa-bar-button);
  padding: 0 6px 0 4px;
  pointer-events: none;
}
.oa-bar-canvasPlaceholderSquare {
  display: grid;
  flex: none;
  place-items: center;
  width: 20px;
  height: 20px;
  border-radius: 5px;
  color: var(--oa-alias-label-primary);
  background: linear-gradient(135deg, color-mix(in srgb, var(--oa-hue-graphite) 85%, var(--oa-alias-label-primary)), var(--oa-hue-graphite));
}
.oa-bar-canvasPlaceholderBar {
  display: block;
  width: 64px;
  height: 10px;
  border-radius: 5px;
  background: color-mix(in srgb, var(--oa-alias-label-primary) 8%, transparent);
  animation: canvasPlaceholderBreathe 1.6s ease-in-out infinite alternate;
}
@keyframes canvasPlaceholderBreathe {
  to { opacity: 0.45; }
}
@media (prefers-reduced-motion: reduce) {
  .oa-bar-canvasPlaceholderBar { animation: none; }
}


.oa-cv-button {
  position: relative;
  box-sizing: border-box;
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 7px;
  height: var(--oa-bar-button);
  padding: 0 6px 0 4px;
  border: 0;
  border-radius: var(--v-canvas-button-radius);
  corner-shape: round;
  background: var(--v-canvas-button-fill);
  box-shadow: inset 0 0 0 1px var(--v-canvas-button-line);
  color: var(--v-canvas-button-text);
  font: inherit;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
}
@media (hover: hover) {
  .oa-cv-button:hover { background: var(--v-hover); }
}
.oa-cv-button[aria-expanded='true'] { background: var(--v-hover-strong); }
.oa-cv-name {
  font-size: var(--oa-shell-font-size);
  line-height: 1.5;
}
.oa-cv-chevron {
  margin-left: -2px;
  color: var(--v-canvas-button-arrow);
}
.oa-cv-buttonDot,
.oa-cv-rowDot {
  flex: none;
  border-radius: 50%;
  corner-shape: round;
  background: var(--oa-canvas-mark);
  box-shadow: 0 0 6px var(--oa-canvas-mark);
}
.oa-cv-buttonDot[data-oa-canvas-mark='info'],
.oa-cv-rowDot[data-oa-canvas-mark='info'] { --oa-canvas-mark: var(--oa-unread); }
.oa-cv-buttonDot[data-oa-canvas-mark='action'],
.oa-cv-rowDot[data-oa-canvas-mark='action'] { --oa-canvas-mark: var(--oa-attention); }
.oa-cv-buttonDot {
  width: 6px;
  height: 6px;
  margin-left: -3px;
}
.oa-cv-rowDot {
  width: 7px;
  height: 7px;
}
.oa-cv-flash {
  position: absolute;
  inset: 0;
  border-radius: inherit;
  corner-shape: inherit;
  pointer-events: none;
  animation: flash 600ms ease-out forwards;
}
@keyframes flash {
  from {
    background: color-mix(in srgb, var(--oa-square-color) 18%, transparent);
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--oa-square-color) 70%, transparent), 0 0 16px var(--oa-square-color);
  }
  to {
    background: transparent;
    box-shadow: none;
  }
}
@media (prefers-reduced-motion: reduce) {
  .oa-cv-flash { animation-duration: 1ms; }
}
.oa-cv-menu {
  position: fixed;
  z-index: 60;
  display: flex;
  flex-direction: column;
  width: 316px;
  box-sizing: border-box;
  padding: 4px;
  outline: none;
  box-shadow: var(--oa-alias-menu-shadow);
  font-size: calc(13px + var(--oa-shell-font-delta));
}
.oa-cv-page {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-height: 0;
}
.oa-cv-page > * { flex: none; }
.oa-cv-page > .oa-cv-list {
  flex: 0 1 auto;
  min-height: 0;
  margin: -4px;
  padding: 4px;
  overflow-x: hidden;
}
.oa-cv-list .oa-cv-row { scroll-margin-block: 16px; }
.oa-cv-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 26px;
  padding: 0 8px;
  font-size: calc(11.5px + var(--oa-shell-font-delta));
  color: var(--oa-alias-label-tertiary);
}
.oa-cv-headKeys { white-space: nowrap; }
.oa-cv-row {
  position: relative;
  display: flex;
  align-items: center;
  gap: 10px;
  height: 40px;
  padding: 0 8px;
  border-radius: 5px;
  cursor: default;
}
.oa-cv-row[data-shown] { background: color-mix(in srgb, var(--oa-alias-label-primary) 5%, transparent); }
.oa-cv-row[aria-selected='true'] { background: var(--oa-alias-bg-multi-select); }
.oa-cv-rowText {
  display: flex;
  flex-direction: column;
  min-width: 0;
  line-height: 1.3;
}
.oa-cv-rowName {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  font-weight: 600;
  color: var(--oa-alias-label-primary);
}
.oa-cv-rowTitle {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.oa-cv-rowText small {
  font-size: calc(11.5px + var(--oa-shell-font-delta));
  color: var(--oa-alias-label-tertiary);
}
.oa-cv-row[aria-selected='true'] .oa-cv-rowText small { color: var(--oa-fg-on-selected-muted); }
.oa-cv-defaultTag {
  display: inline-grid;
  flex: none;
  place-items: center;
  height: 16px;
  padding: 0 5px;
  border-radius: 4px;
  font-size: calc(10.5px + var(--oa-shell-font-delta));
  font-weight: 500;
  color: var(--oa-alias-label-secondary);
  box-shadow: inset 0 0 0 1px var(--oa-border-strong);
}
.oa-cv-row[aria-selected='true'] .oa-cv-defaultTag {
  color: var(--oa-fg-on-selected-muted);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--oa-fg-on-selected-muted) 35%, transparent);
}
.oa-cv-rowEnd {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
}
.oa-cv-check { color: var(--oa-tone-primary); }
.oa-cv-more {
  display: none;
  place-items: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: color-mix(in srgb, var(--oa-alias-label-on-color) 10%, transparent);
  color: var(--oa-alias-label-on-color);
  cursor: pointer;
}
.oa-cv-grip {
  position: absolute;
  top: 13px;
  left: -3px;
  display: none;
  color: color-mix(in srgb, var(--oa-alias-label-on-color) 45%, transparent);
}
@media (hover: hover) {
  .oa-cv-row:hover .oa-cv-more { display: grid; }
  .oa-cv-row:hover .oa-cv-check,
  .oa-cv-row:hover .oa-cv-rowDot { display: none; }
  .oa-cv-row:hover .oa-cv-grip { display: block; }
}
.oa-cv-row[data-dragged] { opacity: 0.3; }
.oa-cv-menu[data-row-lifted] .oa-cv-row { pointer-events: none; }
.oa-cv-lift {
  position: absolute;
  left: 24px;
  right: -20px;
  z-index: 2;
  display: flex;
  align-items: center;
  gap: 10px;
  height: 40px;
  padding: 0 8px;
  border-radius: 6px;
  background:
    linear-gradient(color-mix(in srgb, var(--oa-tone-primary) 12%, transparent), color-mix(in srgb, var(--oa-tone-primary) 12%, transparent)),
    var(--oa-menu-surface-fill);
  box-shadow:
    0 0 0 1px var(--oa-tone-primary),
    0 0 0 5px color-mix(in srgb, var(--oa-tone-primary) 18%, transparent),
    var(--oa-card-shadow-drag);
  transform: rotate(-1.2deg);
  pointer-events: none;
}
.oa-cv-lift .oa-cv-grip { display: block; left: 5px; }
.oa-cv-dropLine {
  position: relative;
  height: 0;
  margin: 0 6px;
}
.oa-cv-dropLine::before {
  content: '';
  position: absolute;
  top: -1px;
  right: 0;
  left: 8px;
  height: 2px;
  border-radius: 1px;
  background: var(--oa-guide);
  box-shadow: var(--oa-guide-glow);
}
.oa-cv-dropLine::after {
  content: '';
  position: absolute;
  top: -4px;
  left: 0;
  width: 8px;
  height: 8px;
  box-sizing: border-box;
  border-radius: 50%;
  corner-shape: round;
  box-shadow: inset 0 0 0 2px var(--oa-guide);
}
.oa-cv-separator {
  height: 1px;
  margin: 4px 0;
  background: var(--oa-border-popup);
}
.oa-cv-action {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 28px;
  padding: 0 8px;
  border-radius: 5px;
  color: var(--oa-alias-label-primary);
  cursor: default;
}
@media (hover: hover) {
  .oa-cv-action:hover { background: var(--oa-alias-bg-multi-select); }
  .oa-cv-action:hover .oa-cv-note { color: var(--oa-fg-on-selected-muted); }
}
.oa-cv-actionIcon { color: var(--oa-alias-menu-icon); }
.oa-cv-note {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  margin-left: auto;
  font-size: calc(12px + var(--oa-shell-font-delta));
  color: var(--oa-alias-label-dimmed);
}
.oa-cv-back {
  display: flex;
  align-items: center;
  gap: 4px;
  width: 100%;
  height: 26px;
  padding: 0 8px;
  border: 0;
  background: transparent;
  font: inherit;
  font-size: calc(11.5px + var(--oa-shell-font-delta));
  color: var(--oa-alias-label-secondary);
  cursor: pointer;
}
.oa-cv-back svg { color: var(--oa-alias-label-tertiary); }
.oa-cv-row[data-deleted] [data-oa-canvas-square] { filter: saturate(0.55) brightness(0.85); }
.oa-cv-restore {
  display: inline-grid;
  place-items: center;
  height: 22px;
  padding: 0 10px;
  border-radius: 5px;
  background: color-mix(in srgb, var(--oa-alias-label-on-color) 14%, transparent);
  font-size: calc(12px + var(--oa-shell-font-delta));
  font-weight: 600;
  color: var(--oa-alias-label-on-color);
}
.oa-cv-empty {
  padding: 18px 8px;
  text-align: center;
  font-size: calc(12px + var(--oa-shell-font-delta));
  color: var(--oa-alias-label-tertiary);
}


.oa-name-card {
  position: fixed;
  z-index: 62;
  top: 44px;
  left: var(--oa-top-row-start);
  width: 320px;
  border-radius: 10px;
  overflow: hidden;
  background: var(--oa-alias-bg-layer-1);
  box-shadow: var(--oa-card-rim), var(--oa-shadow-float);
  font-size: calc(13px + var(--oa-shell-font-delta));
  color: var(--oa-alias-label-secondary);
}
.oa-name-head {
  display: flex;
  align-items: center;
  gap: 10px;
  height: 40px;
  padding: 0 14px;
  background: var(--oa-card-head-bg);
  box-shadow: inset 0 -1px 0 var(--oa-border);
  font-weight: 600;
  color: var(--oa-alias-label-primary);
}
.oa-name-body {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 14px 4px;
}
.oa-name-label {
  display: flex;
  flex-direction: column;
  gap: 8px;
  font-size: calc(11.5px + var(--oa-shell-font-delta));
  color: var(--oa-alias-label-tertiary);
}
.oa-name-field {
  box-sizing: border-box;
  height: 30px;
  padding: 0 10px;
  border: 0;
  border-radius: 6px;
  outline: none;
  background: var(--oa-bg-field);
  box-shadow: inset 0 0 0 1px var(--oa-border-strong);
  font: inherit;
  font-size: calc(13px + var(--oa-shell-font-delta));
  color: var(--oa-alias-label-primary);
  caret-color: var(--oa-tone-primary);
}
.oa-name-field:focus {
  box-shadow: inset 0 0 0 1px var(--oa-focus-ring),
    0 0 0 3px color-mix(in srgb, var(--oa-focus-ring) 25%, transparent);
}
.oa-name-duplicate {
  margin-top: -2px;
  font-size: calc(11.5px + var(--oa-shell-font-delta));
  color: var(--oa-alias-label-dimmed);
}
.oa-name-swatches {
  display: grid;
  grid-template-columns: repeat(9, 1fr);
  gap: 6px;
  margin-top: 4px;
}
.oa-name-swatch {
  position: relative;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: var(--oa-swatch-color);
  box-shadow: inset 0 1px 0 color-mix(in srgb, var(--oa-alias-label-on-color) 25%, transparent);
  cursor: pointer;
}
.oa-name-swatch[data-pointed] {
  box-shadow: 0 0 0 2px var(--oa-alias-bg-layer-1), 0 0 0 4px color-mix(in srgb, var(--oa-alias-label-on-color) 55%, transparent);
}
.oa-name-swatch[aria-checked='true'] {
  box-shadow: 0 0 0 2px var(--oa-alias-bg-layer-1), 0 0 0 4px var(--oa-swatch-color);
}
.oa-name-swatch[aria-checked='true']::after {
  content: '';
  position: absolute;
  top: 50%;
  left: 50%;
  width: 9px;
  height: 5px;
  border-bottom: 2px solid var(--oa-alias-label-on-color);
  border-left: 2px solid var(--oa-alias-label-on-color);
  transform: translate(-50%, -65%) rotate(-45deg);
}
.oa-name-colorName {
  height: 16px;
  font-size: calc(11.5px + var(--oa-shell-font-delta));
  color: var(--oa-alias-label-secondary);
}
.oa-name-foot {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding: 10px 14px 12px;
}
.oa-name-button {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 12px;
  border: 0;
  border-radius: 6px;
  background: var(--oa-alias-bg-layer-2);
  box-shadow: inset 0 0 0 1px var(--oa-border-strong);
  font: inherit;
  font-size: calc(13px + var(--oa-shell-font-delta));
  color: var(--oa-alias-label-primary-dimmed);
  white-space: nowrap;
  cursor: pointer;
}
.oa-name-button kbd {
  font: inherit;
  font-size: calc(11px + var(--oa-shell-font-delta));
  color: var(--oa-alias-label-tertiary);
}
.oa-name-primary {
  background: var(--oa-alias-brand-primary);
  box-shadow: none;
  font-weight: 600;
  color: var(--oa-alias-label-primary-foreground);
}
.oa-name-primary kbd { color: color-mix(in srgb, var(--oa-alias-label-primary-foreground) 70%, transparent); }
.oa-name-primary:disabled {
  opacity: 0.4;
  cursor: default;
}


.oa-zoom-chip {
  flex: none;
  min-width: 40px;
  height: 24px;
  box-sizing: border-box;
  padding: 0 9px;
  border: 0;
  border-radius: 12px;
  background: var(--oa-zoom-pill-bg);
  color: var(--oa-alias-label-primary-dimmed);
  font: inherit;
  font-size: calc(11.5px + var(--oa-shell-font-delta));
  font-variant-numeric: tabular-nums;
  cursor: pointer;
}
.oa-zoom-chip[aria-expanded='true'] {
  background: var(--oa-zoom-pill-bg-open);
}
.oa-zoom-chip[data-side-bar] { padding: 0 2px; }
.oa-zoom-chip[data-locked] {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 0 9px 0 7px;
}
.oa-zoom-chip[data-locked][data-side-bar] {
  flex-direction: column;
  gap: 1px;
  min-width: 32px;
  height: auto;
  padding: 4px 2px;
}
.oa-zoom-lock { color: var(--oa-alias-label-tertiary); }
@media (hover: hover) {
  .oa-zoom-chip:not([aria-expanded='true']):hover { background: var(--oa-zoom-pill-bg-hover); }
}
.oa-zoom-bar {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 2px 4px 4px;
}
.oa-zoom-step,
.oa-zoom-value {
  height: 26px;
  box-sizing: border-box;
  border-radius: 5px;
  box-shadow: inset 0 0 0 1px var(--oa-border-popup);
}
.oa-zoom-step {
  display: grid;
  place-items: center;
  width: 28px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--oa-alias-menu-icon);
  cursor: pointer;
}
.oa-zoom-value {
  display: grid;
  flex: 1;
  place-items: center;
  color: var(--oa-alias-label-primary);
  font-variant-numeric: tabular-nums;
}
@media (hover: hover) {
  .oa-zoom-step:not(:disabled):hover { background: var(--oa-alias-interactive-bg-hover); }
}
.oa-zoom-step:not(:disabled):active { background: var(--oa-alias-interactive-bg-active); }
.oa-zoom-bar[aria-disabled='true'] { opacity: 0.4; }
.oa-zoom-step:disabled { cursor: default; }


.oa-find-area {
  display: contents;
}
.oa-find-panel {
  position: fixed;
  z-index: 2;
  top: 52px;
  left: 50%;
  width: 640px;
  max-height: 560px;
  display: flex;
  flex-direction: column;
  transform: translateX(-50%);
  border-radius: 10px;
  background: var(--oa-alias-bg-layer-1);
  box-shadow: 0 0 0 1px var(--oa-alias-border-l1), var(--oa-card-rim), var(--oa-shadow-popup);
  overflow: hidden;
  animation: panel-in 160ms cubic-bezier(0.2, 0, 0, 1);
}
@keyframes panel-in {
  from {
    opacity: 0;
    transform: translateX(-50%) scale(0.98);
  }
}
@media (prefers-reduced-motion: reduce) {
  .oa-find-panel {
    animation-name: panel-fade;
  }
  @keyframes panel-fade {
    from {
      opacity: 0;
    }
  }
}
.oa-find-field {
  flex: none;
  height: 44px;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 14px;
  background: var(--oa-card-head-bg);
  box-shadow: inset 0 -1px 0 var(--oa-tone-primary);
}
.oa-find-fieldIcon {
  flex: none;
  color: var(--oa-alias-label-tertiary);
}
.oa-find-crumb {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 22px;
  padding: 0 6px;
  border-radius: 5px;
  background: var(--oa-bg-crumb);
  font-size: calc(12.5px + var(--oa-shell-font-delta));
  color: var(--oa-alias-label-secondary);
}
.oa-find-heading {
  display: flex;
  align-items: center;
  height: 28px;
  box-sizing: border-box;
  padding: 4px 10px 0;
  font-size: calc(11px + var(--oa-shell-font-delta));
  letter-spacing: .02em;
  color: var(--oa-alias-label-caption);
}
.oa-find-input {
  flex: 1;
  min-width: 0;
  border: 0;
  outline: 0;
  background: transparent;
  font: inherit;
  font-size: calc(14px + var(--oa-shell-font-delta));
  color: var(--oa-alias-label-primary);
  caret-color: var(--oa-tone-primary);
}
.oa-find-input::placeholder {
  color: var(--oa-alias-label-dimmed);
}
.oa-find-fieldHint {
  flex: none;
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: calc(11px + var(--oa-shell-font-delta));
  color: var(--oa-alias-label-dimmed);
}
.oa-find-key {
  padding: 0 4px;
  border-radius: 4px;
  box-shadow: inset 0 0 0 1px var(--oa-border-popup);
  font: inherit;
  font-size: calc(10.5px + var(--oa-shell-font-delta));
  line-height: calc(16px + var(--oa-shell-font-delta));
  color: var(--oa-alias-label-tertiary);
}
.oa-find-tabs {
  flex: none;
  height: 38px;
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 0 10px;
  box-shadow: inset 0 -1px 0 var(--oa-alias-border-l1);
}
.oa-find-tab {
  height: 24px;
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 0 10px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  font: inherit;
  font-size: calc(12.5px + var(--oa-shell-font-delta));
  color: var(--oa-alias-label-secondary);
  cursor: pointer;
}
.oa-find-tab[aria-selected='true'] {
  background: var(--oa-tab-selected-fill);
  box-shadow: inset 0 0 0 1px var(--oa-tab-selected-stroke);
  color: var(--oa-alias-label-primary);
}
@media (hover: hover) {
  .oa-find-tab:hover {
    background: var(--oa-alias-interactive-bg-hover);
  }
}
.oa-find-pluginMark {
  font-size: calc(10.5px + var(--oa-shell-font-delta));
  color: var(--oa-alias-label-dimmed);
}
.oa-find-scope {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: calc(12px + var(--oa-shell-font-delta));
  color: var(--oa-alias-label-dimmed);
}
.oa-find-scopeColor {
  width: 10px;
  height: 10px;
  border-radius: 3px;
}
.oa-find-results {
  flex: 1;
  min-height: 0;
  padding: 4px 6px;
  overflow-y: auto;
}
.oa-find-notice {
  padding: 28px 12px;
  text-align: center;
  font-size: calc(12.5px + var(--oa-shell-font-delta));
  color: var(--oa-alias-label-tertiary);
}
.oa-find-row {
  height: 34px;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 0 10px;
  border-radius: 6px;
  font-size: calc(13px + var(--oa-shell-font-delta));
  color: var(--oa-alias-label-primary-dimmed);
  cursor: pointer;
}
.oa-find-childRow {
  height: 30px;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 10px 0 45px;
  border-radius: 6px;
  font-size: calc(12.5px + var(--oa-shell-font-delta));
  color: var(--oa-alias-label-primary-dimmed);
  cursor: pointer;
}
.oa-find-row[data-selected],
.oa-find-childRow[data-selected] {
  background: var(--oa-alias-menu-hover);
  color: var(--oa-alias-label-on-color);
}
.oa-find-row[data-selected] .oa-find-rowSubtitle,
.oa-find-childRow[data-selected] .oa-find-rowSubtitle,
.oa-find-row[data-selected] .oa-find-badge,
.oa-find-childRow[data-selected] .oa-find-badge {
  color: var(--oa-fg-on-selected-muted);
}
.oa-find-stripe {
  flex: none;
  width: 3px;
  height: 18px;
  border-radius: 2px;
}
.oa-find-rowIcon {
  flex: none;
  width: 16px;
  height: 16px;
  display: grid;
  place-items: center;
  color: var(--oa-fg-icon);
}
.oa-find-rowIcon[data-accent] {
  color: var(--oa-tone-primary);
}
.oa-find-rowIcon[data-spinning] > svg {
  animation: row-spin 1s steps(8) infinite;
}
@keyframes row-spin {
  to {
    transform: rotate(360deg);
  }
}
@media (prefers-reduced-motion: reduce) {
  .oa-find-rowIcon[data-spinning] > svg {
    animation: none;
  }
}
.oa-find-rowKeys {
  display: flex;
  font-size: calc(12px + var(--oa-shell-font-delta));
  color: var(--oa-alias-label-caption);
}
.oa-find-rowKeys > .oa-find-key {
  padding: 0;
  box-shadow: none;
  font-size: inherit;
  color: inherit;
}
.oa-find-row[data-selected] .oa-find-rowKeys {
  color: var(--oa-fg-on-selected-muted);
}
.oa-find-rowTitle {
  flex: none;
  max-width: 60%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.oa-find-rowSubtitle {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: calc(12px + var(--oa-shell-font-delta));
  color: var(--oa-alias-label-tertiary);
}
.oa-find-rowRight {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 8px;
}
.oa-find-badge {
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: calc(12px + var(--oa-shell-font-delta));
  color: var(--oa-alias-label-caption);
}
.oa-find-badge[data-tone='accent'] {
  color: var(--oa-tone-primary);
}
.oa-find-badge[data-tone='attention'] {
  color: var(--oa-attention);
}
.oa-find-badge[data-tone='secondary'] {
  color: var(--oa-tone-secondary);
}
.oa-find-badge[data-look='dot'] {
  color: var(--oa-alias-label-caption);
}
.oa-find-badgeDot {
  flex: none;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  corner-shape: round;
  background: var(--oa-unread);
  box-shadow: 0 0 6px var(--oa-unread);
}
.oa-find-badge[data-tone='attention'] > .oa-find-badgeDot {
  background: var(--oa-attention);
  box-shadow: 0 0 6px var(--oa-attention);
}
.oa-find-badge[data-look='tag'] {
  height: 18px;
  padding: 0 6px;
  border-radius: 4px;
  background: var(--oa-bg-tag);
  font-size: calc(11px + var(--oa-shell-font-delta));
  line-height: calc(18px + var(--oa-shell-font-delta));
  color: var(--oa-alias-label-secondary);
}
.oa-find-row[data-selected] .oa-find-badge[data-look='tag'] {
  background: var(--oa-bg-tag-selected);
}
.oa-find-match {
  border-radius: 2px;
  background: var(--oa-bg-list-match);
  color: var(--oa-fg-list-match);
}
.oa-find-footer {
  flex: none;
  height: 32px;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 0 12px;
  box-shadow: inset 0 1px 0 var(--oa-alias-border-l1);
  font-size: calc(12px + var(--oa-shell-font-delta));
  color: var(--oa-alias-label-tertiary);
}
.oa-find-footerKeys {
  display: flex;
  align-items: center;
}
.oa-find-footerKeys > .oa-find-key {
  padding: 0;
  box-shadow: none;
  margin-right: 3px;
  font-size: inherit;
  color: var(--oa-alias-label-secondary);
}
.oa-find-footerKeys > .oa-find-key:not(:first-child) {
  margin-left: 14px;
}
.oa-find-footerAction {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--oa-alias-label-primary-dimmed);
}
.oa-find-actionIcon {
  flex: none;
  color: var(--oa-tone-primary);
}
.oa-find-chooser {
  position: fixed;
  z-index: 3;
  top: 52px;
  left: min(calc(50% + 332px), calc(100vw - 352px));
}


.oa-bell-unit {
  position: relative;
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 4px;
}
.oa-bell-unit[data-line-after] {
  flex-direction: row-reverse;
}
.oa-bell-bell {
  position: relative;
}
.oa-bell-badge {
  position: absolute;
  top: 1px;
  right: 1px;
  min-width: 14px;
  height: 14px;
  box-sizing: border-box;
  padding: 0 3px;
  border-radius: 7px;
  background: var(--oa-unread);
  box-shadow: 0 0 0 2px var(--oa-alias-bg-base);
  color: var(--oa-fg-on-tone);
  font-size: calc(9.5px + var(--oa-shell-font-delta));
  font-weight: 700;
  line-height: calc(14px + var(--oa-shell-font-delta));
  text-align: center;
  pointer-events: none;
}
.oa-bell-badge[data-level='action'] {
  background: var(--oa-attention);
  color: var(--oa-fg-on-attention);
}
.oa-bell-line {
  --line-tone: var(--oa-tone-primary);
  --line-tint: var(--oa-notice-bg);
  --line-ring: var(--oa-notice-ring);
  display: inline-flex;
  align-items: center;
  gap: 8px;
  max-width: 332px;
  height: 26px;
  box-sizing: border-box;
  padding: 0 12px 0 10px;
  border-radius: 13px;
  background: linear-gradient(90deg, var(--line-tint), var(--oa-notice-tail) 46%);
  box-shadow: inset 0 0 0 1px var(--line-ring), var(--oa-shadow-notice);
  font-size: calc(12px + var(--oa-shell-font-delta));
  white-space: nowrap;
  cursor: pointer;
  animation: roll-out 180ms var(--oa-ease) backwards;
}
.oa-bell-line[data-level='action'] {
  --line-tone: var(--oa-attention);
  --line-tint: var(--oa-notice-bg-attention);
  --line-ring: var(--oa-notice-ring-attention);
}
.oa-bell-line[data-leaving] {
  animation: roll-in 140ms var(--oa-ease) both;
}
.oa-bell-unit[data-side-bar] .oa-bell-line {
  position: absolute;
  top: 50%;
  z-index: 1;
  height: 32px;
  border-radius: 8px;
  transform: translateY(-50%);
}
.oa-bell-unit[data-edge='left'] .oa-bell-line { left: calc(100% + 16px); }
.oa-bell-unit[data-edge='right'] .oa-bell-line { right: calc(100% + 16px); }
.oa-bell-unit[data-side-bar] .oa-bell-line::before {
  content: '';
  position: absolute;
  top: 50%;
  width: 9px;
  height: 9px;
  background: inherit;
  transform: translateY(-50%) rotate(45deg);
}
.oa-bell-unit[data-edge='left'] .oa-bell-line::before {
  left: -5px;
  box-shadow: -1px 1px 0 0 var(--line-ring);
}
.oa-bell-unit[data-edge='right'] .oa-bell-line::before {
  right: -5px;
  box-shadow: 1px -1px 0 0 var(--line-ring);
}
.oa-bell-dot {
  flex: none;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  corner-shape: round;
  background: var(--line-tone);
  box-shadow: 0 0 8px var(--line-tone);
}
.oa-bell-title,
.oa-bell-event,
.oa-bell-summary {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}
.oa-bell-title {
  flex: 0 1000000 auto;
  font-weight: 600;
  color: var(--oa-alias-label-primary);
}
.oa-bell-event {
  flex: 0 1 auto;
  color: var(--oa-alias-label-secondary);
}
.oa-bell-summary {
  flex: 0 1000000000000 auto;
  color: var(--oa-alias-label-tertiary);
}
.oa-bell-go {
  flex: none;
  height: 20px;
  margin-right: -6px;
  padding: 0 8px;
  border: 0;
  border-radius: 10px;
  background: color-mix(in srgb, var(--line-tone) 30%, transparent);
  font: inherit;
  font-weight: 600;
  line-height: 20px;
  color: var(--oa-alias-label-primary);
  cursor: pointer;
}
.oa-bell-go:not(:last-child) { margin-right: 0; }
@keyframes roll-out {
  from { opacity: 0; clip-path: inset(0 0 0 100% round 13px); }
  to { opacity: 1; clip-path: inset(0 0 0 0 round 13px); }
}
@keyframes roll-in {
  from { opacity: 1; clip-path: inset(0 0 0 0 round 13px); }
  to { opacity: 0; clip-path: inset(0 0 0 100% round 13px); }
}
@keyframes fade-in { from { opacity: 0; } to { opacity: 1; } }
@keyframes fade-out { from { opacity: 1; } to { opacity: 0; } }
@media (prefers-reduced-motion: reduce) {
  .oa-bell-line { animation-name: fade-in; }
  .oa-bell-line[data-leaving] { animation-name: fade-out; }
}


.oa-notice-center {
  max-height: calc(100vh - 56px);
}
.oa-notice-title {
  font-weight: 600;
  color: var(--oa-alias-label-primary);
}
.oa-notice-unread {
  margin-left: 6px;
  font-size: calc(12px + var(--oa-shell-font-delta));
  color: var(--oa-alias-label-tertiary);
}
.oa-notice-grow {
  flex: 1;
}
.oa-notice-filters {
  display: flex;
  flex: none;
  align-items: center;
  gap: 6px;
  padding: 9px 12px 6px;
}
.oa-notice-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 24px;
  padding: 0 10px;
  border: 0;
  border-radius: 12px;
  background: transparent;
  box-shadow: inset 0 0 0 1px var(--oa-border-strong);
  font: inherit;
  font-size: calc(12px + var(--oa-shell-font-delta));
  color: var(--oa-alias-label-secondary);
  white-space: nowrap;
  cursor: pointer;
}
.oa-notice-chip[data-filter='action'] {
  color: var(--oa-attention-fg);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--oa-attention) 45%, transparent);
}
.oa-notice-chip[aria-pressed='true'] {
  background: var(--oa-alias-bg-multi-select);
  box-shadow: none;
  color: var(--oa-alias-label-on-color);
}
.oa-notice-chipCount {
  color: var(--oa-alias-label-tertiary);
}
.oa-notice-chip[aria-pressed='true'] .oa-notice-chipCount {
  color: var(--oa-fg-on-selected-muted);
}
.oa-notice-dnd {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-left: auto;
  font-size: calc(12px + var(--oa-shell-font-delta));
  color: var(--oa-alias-label-tertiary);
}
.oa-notice-dnd .oa-notice-dndSwitch {
  width: 26px;
  height: 15px;
}
.oa-notice-dnd .oa-notice-dndSwitch > span {
  width: 11px;
  height: 11px;
}
.oa-notice-dnd .oa-notice-dndSwitch[aria-checked='true'] > span {
  transform: translateX(11px);
}
.oa-notice-dndBar {
  display: flex;
  flex: none;
  align-items: center;
  gap: 8px;
  margin: 2px 12px 4px;
  padding: 7px 10px;
  border-radius: 6px;
  background: var(--oa-bg-strip);
  box-shadow: inset 0 0 0 1px var(--oa-border-popup);
  font-size: calc(12px + var(--oa-shell-font-delta));
  color: var(--oa-alias-label-secondary);
}
.oa-notice-dndBar > svg {
  flex: none;
  color: var(--oa-alias-label-tertiary);
}
.oa-notice-dndText b {
  font-weight: 600;
  color: var(--oa-alias-label-primary);
}
.oa-notice-dndText b::after {
  content: ' · ';
  font-weight: 400;
  color: var(--oa-alias-label-secondary);
}
.oa-notice-link {
  margin-left: auto;
  padding: 0;
  border: 0;
  background: none;
  font: inherit;
  font-weight: 600;
  color: var(--oa-alias-link);
  cursor: pointer;
}
.oa-notice-list {
  flex: 1;
  min-height: 0;
  overflow: hidden auto;
  padding-bottom: 6px;
  --oa-scrollbar-thumb: var(--oa-alias-scrollbar-bg-l2);
  --oa-scrollbar-thumb-hover: var(--oa-alias-scrollbar-hover-l2);
}
.oa-notice-groupHead {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 10px 14px 4px;
  font-size: calc(11px + var(--oa-shell-font-delta));
  letter-spacing: 0.02em;
  color: var(--oa-alias-label-caption);
}
.oa-notice-groupHead[data-group='action'] {
  color: var(--oa-attention-fg);
}
.oa-notice-groupNote {
  margin-left: auto;
  color: var(--oa-alias-label-tertiary);
}
.oa-notice-row {
  --kind-color: var(--oa-tone-primary);
  position: relative;
  display: grid;
  grid-template-columns: 26px minmax(0, 1fr) auto;
  column-gap: 10px;
  padding: 8px 12px 8px 14px;
  cursor: pointer;
  outline: none;
}
.oa-notice-row[data-selected] { background: var(--oa-alias-interactive-bg-hover); }
.oa-notice-row:focus-visible { box-shadow: inset 0 0 0 1px var(--oa-tone-primary); }
.oa-notice-row[data-merged] { cursor: default; }
.oa-notice-row[data-tone='attention'] { --kind-color: var(--oa-attention); }
.oa-notice-row[data-tone='secondary'] { --kind-color: var(--oa-tone-secondary); }
.oa-notice-row[data-tone='success'] { --kind-color: var(--oa-alias-state-success-primary); }
.oa-notice-row[data-tone='danger'] { --kind-color: var(--oa-alias-state-error-primary); }
.oa-notice-row[data-tone='muted'] { --kind-color: var(--oa-alias-label-tertiary); }
.oa-notice-row[data-tone='link'] { --kind-color: var(--oa-alias-link); }
.oa-notice-row:not([data-read])::before {
  content: '';
  position: absolute;
  top: 12px;
  left: 4px;
  width: 5px;
  height: 5px;
  border-radius: 50%;
  corner-shape: round;
  background: var(--oa-unread);
  box-shadow: 0 0 6px var(--oa-unread);
}
.oa-notice-row[data-amber]:not([data-read])::before {
  background: var(--oa-attention);
  box-shadow: 0 0 6px var(--oa-attention);
}
.oa-notice-kind {
  display: grid;
  grid-row: 1 / span 2;
  width: 26px;
  height: 26px;
  place-items: center;
  border-radius: 7px;
  background: color-mix(in srgb, var(--kind-color) 16%, transparent);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--kind-color) 28%, transparent);
  color: var(--kind-color);
}
.oa-notice-titleLine {
  display: flex;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
  white-space: nowrap;
}
.oa-notice-rowTitle {
  overflow: hidden;
  font-weight: 600;
  color: var(--oa-alias-label-primary);
  text-overflow: ellipsis;
}
.oa-notice-event {
  flex: none;
  font-size: calc(12px + var(--oa-shell-font-delta));
  color: var(--oa-alias-label-secondary);
}
.oa-notice-row[data-read] .oa-notice-rowTitle {
  font-weight: 500;
  color: var(--oa-alias-label-secondary);
}
.oa-notice-row[data-read] .oa-notice-kind {
  filter: saturate(0.4);
  opacity: 0.75;
}
.oa-notice-time {
  grid-row: 1;
  grid-column: 3;
  font-size: calc(11px + var(--oa-shell-font-delta));
  color: var(--oa-alias-label-caption);
  white-space: nowrap;
}
.oa-notice-hoverButtons {
  display: none;
  grid-row: 1;
  grid-column: 3;
  gap: 2px;
  margin-top: -4px;
}
.oa-notice-hoverButtons button {
  display: grid;
  width: 22px;
  height: 22px;
  padding: 0;
  place-items: center;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--oa-alias-menu-icon);
  cursor: pointer;
}
.oa-notice-summary {
  display: -webkit-box;
  grid-column: 2;
  margin-top: 1px;
  overflow: hidden;
  font-size: calc(12px + var(--oa-shell-font-delta));
  line-height: 1.5;
  color: var(--oa-alias-label-tertiary);
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}
.oa-notice-source {
  display: flex;
  grid-column: 2;
  align-items: center;
  gap: 6px;
  margin-top: 3px;
  font-size: calc(11px + var(--oa-shell-font-delta));
  color: var(--oa-alias-label-caption);
}
.oa-notice-source > :where(:nth-child(n + 2))::before {
  content: '·';
  margin-right: 6px;
}
.oa-notice-canvas {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.oa-notice-canvasColor {
  width: 8px;
  height: 8px;
  border-radius: 2px;
}
.oa-notice-sync {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  height: 16px;
  padding: 0 6px 0 4px;
  border-radius: 8px;
  background: color-mix(in srgb, var(--oa-tone-secondary) 14%, transparent);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--oa-tone-secondary) 35%, transparent);
  font-size: calc(10.5px + var(--oa-shell-font-delta));
  font-weight: 600;
  line-height: calc(16px + var(--oa-shell-font-delta));
  color: var(--oa-tone-secondary);
}
.oa-notice-source > .oa-notice-sync::before {
  content: none;
}
.oa-notice-actions {
  display: flex;
  flex-wrap: wrap;
  grid-column: 2 / span 2;
  align-items: center;
  gap: 6px;
  margin-top: 7px;
}
.oa-notice-actionButton[data-primary] {
  box-shadow: none;
  background: var(--oa-attention);
  color: var(--oa-fg-on-attention);
  font-weight: 600;
}
.oa-notice-keycap {
  margin-right: 6px;
  padding: 0 4px;
  border-radius: 3px;
  box-shadow: inset 0 0 0 1px var(--oa-border-strong);
  font-family: var(--oa-font-family-keys);
  font-size: calc(10.5px + var(--oa-shell-font-delta));
}
.oa-notice-keycapInline {
  margin-left: 4px;
  font-family: var(--oa-font-family-keys);
  font-size: calc(10.5px + var(--oa-shell-font-delta));
  opacity: 0.7;
}
.oa-notice-go,
.oa-notice-more {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 0;
  border: 0;
  background: transparent;
  font: inherit;
  font-size: calc(12px + var(--oa-shell-font-delta));
  color: var(--oa-alias-label-secondary);
  cursor: pointer;
}
.oa-notice-go { margin-left: auto; }
.oa-notice-more {
  grid-column: 2;
  justify-self: start;
  gap: 4px;
  margin-top: 4px;
}
.oa-notice-commandArea {
  display: flex;
  grid-column: 2 / span 2;
  flex-direction: column;
  margin-top: 8px;
}
.oa-notice-commandArea > .oa-notice-actions { margin-top: 8px; }
.oa-notice-command {
  padding: 6px 10px;
  border-radius: 6px;
  background: var(--oa-bg-field);
  box-shadow: inset 0 0 0 1px var(--oa-border-popup);
  font: calc(12px + var(--oa-shell-font-delta)) / 1.6 var(--oa-font-mono, ui-monospace, monospace);
  color: var(--oa-alias-label-primary);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.oa-notice-commandCwd { color: var(--oa-alias-label-tertiary); }
.oa-notice-settled {
  display: flex;
  grid-column: 2 / span 2;
  align-items: center;
  gap: 6px;
  margin-top: 8px;
  font-size: calc(12px + var(--oa-shell-font-delta));
  color: var(--oa-alias-state-success-primary);
}
.oa-notice-actionButton {
  display: inline-flex;
  align-items: center;
  height: 24px;
  padding: 0 10px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  box-shadow: inset 0 0 0 1px var(--oa-border-strong);
  font: inherit;
  font-size: calc(12px + var(--oa-shell-font-delta));
  color: var(--oa-alias-label-primary-dimmed);
  white-space: nowrap;
  cursor: pointer;
}
.oa-notice-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 120px 40px;
  text-align: center;
}
.oa-notice-empty > svg {
  color: var(--oa-alias-label-caption);
}
.oa-notice-empty b {
  font-size: calc(13px + var(--oa-shell-font-delta));
  font-weight: 600;
  color: var(--oa-alias-label-secondary);
}
.oa-notice-empty span {
  font-size: calc(12px + var(--oa-shell-font-delta));
  line-height: 1.6;
  color: var(--oa-alias-label-caption);
}
.oa-notice-undo {
  display: flex;
  flex: none;
  align-items: center;
  gap: 8px;
  height: 34px;
  margin: 0 10px 8px;
  padding: 0 10px;
  border-radius: 8px;
  background: var(--oa-alias-bg-layer-2);
  box-shadow: inset 0 0 0 1px var(--oa-border-popup), var(--oa-shadow-popup);
  font-size: calc(12px + var(--oa-shell-font-delta));
  color: var(--oa-alias-label-primary-dimmed);
}
.oa-notice-undo > svg {
  color: var(--oa-alias-label-tertiary);
}
.oa-notice-footer {
  display: flex;
  flex: none;
  align-items: center;
  gap: 14px;
  height: 36px;
  padding: 0 14px;
  border-top: 1px solid var(--oa-border);
}
.oa-notice-footer button {
  padding: 0;
  border: 0;
  background: none;
  font: inherit;
  font-size: calc(12px + var(--oa-shell-font-delta));
  color: var(--oa-alias-label-secondary);
  cursor: pointer;
}
.oa-notice-footer .oa-notice-footerEnd {
  margin-left: auto;
  color: var(--oa-alias-label-tertiary);
}
.oa-notice-footer button[aria-disabled='true'] {
  opacity: 0.4;
  cursor: default;
}
@media (hover: hover) {
  .oa-notice-row:hover {
    background: var(--oa-alias-interactive-bg-hover);
  }
  .oa-notice-row:hover .oa-notice-time {
    display: none;
  }
  .oa-notice-row:hover .oa-notice-hoverButtons {
    display: flex;
  }
  .oa-notice-hoverButtons button:hover,
  .oa-notice-go:hover,
  .oa-notice-more:hover {
    color: var(--oa-alias-label-primary);
  }
  .oa-notice-actionButton:not([data-primary]):hover {
    background: var(--oa-alias-interactive-bg-hover);
  }
  .oa-notice-chip:not([aria-pressed='true']):hover {
    background: var(--oa-alias-interactive-bg-hover);
  }
  .oa-notice-footer button:not([aria-disabled='true']):hover {
    color: var(--oa-alias-label-primary);
  }
}
@media (hover: none) {
  .oa-notice-row .oa-notice-time {
    display: none;
  }
  .oa-notice-row .oa-notice-hoverButtons {
    display: flex;
  }
}
.oa-notice-centerRoot { display: contents; }
.oa-notice-whereChooser {
  position: fixed;
  z-index: 1;
}


.oa-editor-editor {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
  user-select: none;
  touch-action: none;
}
.oa-editor-icon,
.oa-editor-tile,
.oa-editor-target {
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
}
.oa-editor-picture {
  --bar-editor-canvas-start: calc(var(--oa-top-row-start) * var(--bar-editor-scale));
  --bar-editor-canvas-width: 98px;
  position: relative;
  flex: none;
  height: clamp(200px, calc(100vh - 660px), 320px);
  overflow: hidden;
  border: 1px solid var(--oa-border);
  border-radius: 11px;
  background:
    radial-gradient(320px 170px at 50px 0, color-mix(in srgb, var(--bar-editor-canvas) 24%, transparent), transparent),
    var(--oa-alias-bg-base);
}
.oa-editor-scene {
  position: absolute;
  inset: 0;
  pointer-events: none;
}
.oa-editor-lights {
  --light: calc(14px * var(--bar-editor-scale));
  position: absolute;
  top: calc(var(--oa-bar-row) - var(--light) / 2);
  left: calc(22px * var(--bar-editor-scale) - var(--light) / 2);
  display: flex;
  gap: calc(23px * var(--bar-editor-scale) - var(--light));
}
.oa-editor-lights i {
  width: var(--light);
  height: var(--light);
  border-radius: 50%;
  corner-shape: round;
  background: var(--oa-window-close);
}
html[data-fullscreen] .oa-editor-lights {
  display: none;
}
.oa-editor-lights i:nth-child(2) {
  background: var(--oa-window-minimize);
}
.oa-editor-lights i:nth-child(3) {
  background: var(--oa-window-zoom);
}
.oa-editor-canvas {
  position: absolute;
  top: calc(var(--oa-bar-row) - var(--oa-bar-button) / 2);
  left: var(--bar-editor-canvas-start);
  display: flex;
  align-items: center;
  gap: 6px;
  box-sizing: border-box;
  width: var(--bar-editor-canvas-width);
  height: var(--oa-bar-button);
  padding-left: calc(4px * var(--bar-editor-scale));
  font-weight: 600;
  font-size: 11px;
}
.oa-editor-canvas > span:last-child {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.oa-editor-noColor {
  flex: none;
  width: 16px;
  height: 16px;
  border-radius: 4px;
  background: var(--bar-editor-canvas);
}
.oa-editor-card {
  position: absolute;
  box-sizing: border-box;
  overflow: hidden;
  border: 1px solid var(--oa-border);
  border-radius: 8px;
  background: var(--oa-alias-bg-layer-1);
  box-shadow: var(--oa-shadow-popup);
}
.oa-editor-card header {
  height: 24px;
  padding: 0 10px;
  border-bottom: 1px solid var(--oa-border);
  color: var(--oa-alias-label-secondary);
  font-size: 10.5px;
  line-height: 24px;
}
.oa-editor-card u {
  display: block;
  height: 6px;
  margin: 9px 12px;
  border-radius: 3px;
  background: var(--oa-border);
}
.oa-editor-cardMain {
  inset: 42px auto 42px 42px;
  width: 44%;
}
.oa-editor-cardTop {
  inset: 42px 42px 46% calc(44% + 51px);
}
.oa-editor-cardBottom {
  inset: 56% 42px 42px calc(44% + 51px);
}
.oa-editor-newCard {
  inset: 52px 28%;
}
.oa-editor-grid {
  display: grid;
  grid-template-columns: repeat(3, 30px);
  gap: 12px;
  place-content: center;
  height: calc(100% - 25px);
}
.oa-editor-grid span {
  display: grid;
  place-items: center;
  height: 30px;
  border-radius: 8px;
  background: var(--oa-alias-bg-overlay);
  color: var(--oa-alias-label-secondary);
}
.oa-editor-picture .oa-editor-edge {
  --oa-bar-bottom: calc(2 * var(--oa-bar-row));
  gap: var(--oa-bar-gap);
}
.oa-editor-picture .oa-editor-edge[data-bar="top"] {
  left: calc(var(--bar-editor-canvas-start) + var(--bar-editor-canvas-width) + var(--oa-bar-gap));
}
.oa-editor-place {
  position: relative;
  display: flex;
  flex: 1 1 calc(var(--bar-editor-icons) * (var(--oa-bar-button) + var(--oa-bar-gap)));
  min-width: 0;
  min-height: 0;
  border-radius: 6px;
}
.oa-editor-edge[data-bar="top"] .oa-editor-place,
.oa-editor-edge[data-bar="bottom"] .oa-editor-place {
  height: var(--oa-bar-button);
}
.oa-editor-edge[data-bar="left"] .oa-editor-place,
.oa-editor-edge[data-bar="right"] .oa-editor-place {
  width: var(--oa-bar-button);
}
.oa-editor-place[data-active] {
  outline: 1px dashed var(--oa-tab-selected-stroke);
  outline-offset: 1px;
  background: color-mix(in srgb, var(--oa-tone-primary) 7%, transparent);
}
.oa-editor-place[data-hot] {
  outline: 1px solid var(--oa-tone-primary);
  background: color-mix(in srgb, var(--oa-tone-primary) 22%, transparent);
}
.oa-editor-editor .oa-editor-target {
  position: absolute;
  inset: 0;
  display: grid;
  place-content: center;
  border-radius: 6px;
  color: var(--oa-specific-request-label);
  font-size: 11px;
  white-space: nowrap;
}
.oa-editor-edge[data-bar="left"] .oa-editor-target,
.oa-editor-edge[data-bar="right"] .oa-editor-target {
  writing-mode: vertical-rl;
  letter-spacing: 1px;
}
.oa-editor-place[data-empty]:not([data-active])::before {
  content: "";
  position: absolute;
  inset: 0 auto auto 0;
  box-sizing: border-box;
  width: var(--oa-bar-button);
  height: var(--oa-bar-button);
  border: 1px dashed color-mix(in srgb, var(--oa-alias-label-primary) 16%, transparent);
  border-radius: 6px;
}
.oa-editor-place[data-empty][data-segment="end"]::before {
  inset: auto 0 0 auto;
}
@media (hover: hover) {
  .oa-editor-picture:hover .oa-editor-place[data-empty]::before {
    border-color: color-mix(in srgb, var(--oa-alias-label-primary) 34%, transparent);
  }
}
.oa-editor-icons {
  position: relative;
  display: flex;
  flex: 1;
  align-items: center;
  gap: clamp(
    0px,
    (100% - var(--bar-editor-icons) * var(--oa-bar-button)) / max(1, var(--bar-editor-icons) - 1),
    var(--oa-bar-gap)
  );
  min-width: 0;
  min-height: 0;
  pointer-events: none;
}
.oa-editor-icons > * {
  pointer-events: auto;
}
.oa-editor-edge[data-bar="left"] .oa-editor-icons,
.oa-editor-edge[data-bar="right"] .oa-editor-icons {
  flex-direction: column;
}
.oa-editor-place[data-segment="end"] .oa-editor-icons {
  justify-content: flex-end;
}
.oa-editor-folded {
  display: flex;
  flex: 0 1 var(--oa-bar-button);
  min-width: 0;
  min-height: 0;
}
.oa-editor-foldedAnchor {
  min-width: 0;
  min-height: 0;
}
.oa-editor-foldedAnchor .oa-editor-icon {
  max-height: 100%;
}
.oa-editor-editor .oa-editor-icon {
  position: relative;
  display: grid;
  flex: 0 1 var(--oa-bar-button);
  place-items: center;
  box-sizing: border-box;
  min-width: 0;
  min-height: 0;
  border-radius: 6px;
  color: var(--v-bar-icon);
  font-size: 10.5px;
  cursor: grab;
}
.oa-editor-edge .oa-editor-icon {
  width: var(--oa-bar-button);
  height: var(--oa-bar-button);
}
.oa-editor-editor .oa-editor-icon[data-folded] {
  font-weight: 600;
  cursor: pointer;
}
.oa-editor-editor .oa-editor-icon[data-zoom] {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: center;
  gap: 3px;
  width: auto;
  height: calc(24px * var(--bar-editor-scale));
  padding: 0 7px;
  border-radius: 9px;
  background: var(--oa-bg-tag);
}
.oa-editor-edge[data-bar="left"] .oa-editor-icon[data-zoom],
.oa-editor-edge[data-bar="right"] .oa-editor-icon[data-zoom] {
  flex-direction: column;
  height: auto;
  min-height: var(--oa-bar-button);
  padding: 0 1px;
  font-size: 9.5px;
  line-height: 1;
}
.oa-editor-editor .oa-editor-icon[aria-pressed="true"],
.oa-editor-editor .oa-editor-tile[aria-pressed="true"] {
  background: var(--oa-alias-appearance-selected-fill);
  box-shadow: inset 0 0 0 1px var(--oa-tone-primary);
}
.oa-editor-editor .oa-editor-icon[data-lifted] {
  opacity: .25;
}
.oa-editor-icon svg {
  max-width: 100%;
  max-height: 100%;
}
.oa-editor-glyph {
  display: grid;
  place-items: center;
  max-width: 100%;
  max-height: 100%;
  min-height: 0;
}
.oa-editor-picture[data-hidden] .oa-editor-icon,
.oa-editor-picture[data-hidden] .oa-editor-place[data-empty]::before {
  opacity: .3;
}
.oa-editor-line {
  position: absolute;
  border-radius: 2px;
  background: var(--oa-tone-primary);
  pointer-events: none;
}
.oa-editor-edge[data-bar="top"] .oa-editor-line,
.oa-editor-edge[data-bar="bottom"] .oa-editor-line {
  inset-block: 3px;
  width: 2px;
  transform: translateX(-50%);
}
.oa-editor-edge[data-bar="left"] .oa-editor-line,
.oa-editor-edge[data-bar="right"] .oa-editor-line {
  inset-inline: 3px;
  height: 2px;
  transform: translateY(-50%);
}
.oa-editor-list {
  flex: 1;
  min-height: 150px;
  overflow-y: auto;
  margin-top: 10px;
  padding: 4px 2px 10px;
  border-radius: 10px;
  touch-action: pan-y;
}
.oa-editor-list[data-active] {
  background: color-mix(in srgb, var(--oa-tone-primary) 9%, transparent);
  box-shadow: inset 0 0 0 1px var(--oa-tab-selected-stroke);
}
.oa-editor-group + .oa-editor-group {
  margin-top: 10px;
}
.oa-editor-tiles {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(58px, 1fr));
  gap: 2px;
}
.oa-editor-editor .oa-editor-tile {
  display: grid;
  align-content: start;
  justify-items: center;
  gap: 5px;
  min-width: 0;
  padding: 7px 1px 5px;
  border-radius: 8px;
  color: var(--oa-alias-label-secondary);
  font-size: 11.5px;
  cursor: grab;
}
.oa-editor-square {
  position: relative;
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border-radius: 8px;
  background: var(--oa-alias-bg-overlay);
  box-shadow: inset 0 0 0 1px var(--oa-border-strong);
  color: var(--v-bar-icon);
}
.oa-editor-tile[data-placed] .oa-editor-square {
  background: var(--oa-alias-appearance-selected-fill);
  box-shadow: inset 0 0 0 1px var(--oa-alias-appearance-selected-border);
}
.oa-editor-tile[data-placed] .oa-editor-glyph {
  opacity: .55;
}
.oa-editor-editor .oa-editor-tile[data-lifted] {
  opacity: .3;
}
.oa-editor-check {
  position: absolute;
  top: -5px;
  right: -5px;
  display: grid;
  place-items: center;
  width: 15px;
  height: 15px;
  border-radius: 50%;
  corner-shape: round;
  background: var(--oa-tone-primary);
  box-shadow: 0 0 0 2px var(--oa-alias-bg-layer-1);
  color: var(--oa-alias-label-on-color);
}
.oa-editor-check svg {
  stroke-width: 3.4;
}
.oa-editor-name {
  display: -webkit-box;
  max-width: 100%;
  overflow: hidden;
  line-height: 15px;
  text-align: center;
  overflow-wrap: anywhere;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}
.oa-editor-none {
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 6px 0 0;
  color: var(--oa-alias-label-secondary);
}
.oa-editor-noneIcon {
  display: grid;
  flex: none;
  place-items: center;
  width: 40px;
  height: 40px;
  border: 1px dashed var(--oa-border-strong);
  border-radius: 11px;
  color: var(--oa-alias-label-tertiary);
}
.oa-editor-ghost {
  position: fixed;
  z-index: 3;
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  border-radius: 9px;
  background: var(--oa-card-head-bg);
  box-shadow: 0 0 0 1px var(--oa-tone-primary), var(--oa-shadow-popup);
  transform: translate(-50%, -50%) rotate(-4deg);
  pointer-events: none;
}
@media (hover: hover) {
  .oa-editor-editor .oa-editor-icon:not([aria-pressed="true"]):not([data-zoom]):hover,
  .oa-editor-editor .oa-editor-tile:not([aria-pressed="true"]):hover {
    background: var(--oa-alias-interactive-bg-hover);
  }
}

.oa-settings-layer {
  position: fixed;
  inset: 0;
  z-index: 100;
  display: grid;
  place-items: center;
  overflow: hidden;
  color: var(--oa-alias-label-primary);
  font-size: var(--oa-shell-font-size);
  line-height: 20px;
}
.oa-settings-shade {
  position: absolute;
  inset: 0;
  background: var(--oa-bg-scrim);
  animation: shade-in 220ms ease;
}
.oa-settings-panel {
  --settings-nav-width: 236px;
  --settings-page-inset: 32px;
  position: relative;
  display: grid;
  grid-template-columns: var(--settings-nav-width) minmax(0, 1fr);
  box-sizing: border-box;
  width: min(1132px, calc(100vw - 112px));
  height: min(840px, calc(100vh - 108px));
  margin-bottom: 24px;
  overflow: hidden;
  border: 1px solid var(--oa-border);
  border-radius: 14px;
  background: var(--oa-alias-bg-layer-1);
  box-shadow: var(--oa-shadow-popup);
  outline: none;
  transform-origin: calc(100% + 40px) 0;
  animation: oa-settings-in 320ms cubic-bezier(.16, 1, .3, 1);
}
.oa-settings-layer[data-leaving] .oa-settings-shade {
  animation: shade-out 200ms ease forwards;
}
.oa-settings-layer[data-leaving] .oa-settings-panel {
  animation: oa-settings-out 200ms ease-in forwards;
}
@keyframes shade-in {
  from { opacity: 0; }
}
@keyframes shade-out {
  to { opacity: 0; }
}
@keyframes oa-settings-in {
  from {
    opacity: 0;
    transform: scale(.5);
  }
}
@keyframes oa-settings-out {
  to {
    opacity: 0;
    transform: scale(.5);
  }
}
@media (prefers-reduced-motion: reduce) {
  .oa-settings-shade,
  .oa-settings-panel,
  .oa-settings-layer[data-leaving] .oa-settings-shade,
  .oa-settings-layer[data-leaving] .oa-settings-panel {
    animation: none;
  }
}
:where(.oa-settings-panel) button {
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  text-align: start;
  cursor: pointer;
}
:where(.oa-settings-panel) :focus-visible {
  outline: 2px solid var(--oa-focus-ring);
  outline-offset: -2px;
}
.oa-settings-nav {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  padding: 12px 10px;
  border-inline-end: 1px solid var(--oa-border);
  background: var(--oa-bg-side);
}
.oa-settings-panel .oa-settings-back {
  display: flex;
  flex: none;
  align-items: center;
  gap: 8px;
  height: 30px;
  padding: 0 8px;
  border-radius: 7px;
  color: var(--oa-alias-label-secondary);
}
.oa-settings-field {
  display: flex;
  flex: none;
  align-items: center;
  gap: 8px;
  box-sizing: border-box;
  height: 32px;
  margin: 6px 0 4px;
  padding: 0 6px 0 10px;
  border: 1px solid var(--oa-border-field);
  border-radius: 8px;
  background: var(--oa-bg-field);
  color: var(--oa-alias-label-tertiary);
}
.oa-settings-field:focus-within {
  border-color: var(--oa-focus-ring);
}
.oa-settings-field input {
  flex: 1;
  min-width: 0;
  padding: 0;
  border: 0;
  background: none;
  color: var(--oa-alias-label-primary);
  font: inherit;
}
.oa-settings-panel .oa-settings-field input:focus-visible {
  outline: none;
}
.oa-settings-field input::placeholder {
  color: var(--oa-alias-label-tertiary);
}
.oa-settings-field button {
  display: grid;
  flex: none;
  place-items: center;
  width: 20px;
  height: 20px;
  border-radius: 5px;
}
.oa-settings-tree {
  min-height: 0;
  overflow-y: auto;
  margin-inline-end: -10px;
  padding: 0 0 8px;
  scrollbar-gutter: stable;
}
.oa-settings-row {
  display: flex;
  align-items: center;
  box-sizing: border-box;
  height: 31px;
  padding-inline: 14px 8px;
  border-radius: 7px;
  white-space: nowrap;
  cursor: pointer;
}
.oa-settings-row[aria-level="1"] {
  height: 28px;
  margin-top: 10px;
  padding-inline-start: 0;
  font-weight: 600;
}
.oa-settings-row[aria-level="1"]:first-child {
  margin-top: 6px;
}
.oa-settings-row[aria-level="3"] {
  height: 28px;
  padding-inline-start: 61px;
  color: var(--oa-alias-label-secondary);
}
.oa-settings-row[aria-selected="true"] {
  background: var(--oa-alias-bg-overlay);
  color: var(--oa-alias-label-primary);
}
.oa-settings-arrow {
  display: grid;
  flex: none;
  place-items: center;
  width: 20px;
  height: 24px;
  border-radius: 5px;
  color: var(--oa-alias-label-tertiary);
}
.oa-settings-icon {
  display: grid;
  flex: none;
  margin-inline: 2px 9px;
  color: var(--oa-alias-label-secondary);
}
.oa-settings-row[aria-selected="true"] .oa-settings-icon {
  color: inherit;
}
.oa-settings-name {
  overflow: hidden;
  text-overflow: ellipsis;
}
.oa-settings-name mark {
  border-radius: 3px;
  background: var(--oa-bg-list-match);
  color: var(--oa-fg-list-match);
}
.oa-settings-host {
  min-width: 0;
  margin-inline: auto -6px;
  padding-inline-start: 8px;
  color: var(--oa-alias-label-secondary);
  font-weight: 400;
  font-size: calc(12px + var(--oa-shell-font-delta));
}
.oa-settings-gear {
  position: relative;
}
.oa-settings-mark,
.oa-settings-gearMark {
  flex: none;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  corner-shape: round;
  background: var(--oa-focus-ring);
}
.oa-settings-mark {
  margin-inline-start: 8px;
}
.oa-settings-count {
  display: grid;
  flex: none;
  place-items: center;
  box-sizing: border-box;
  min-width: 18px;
  height: 18px;
  margin-inline-start: auto;
  padding: 0 5px;
  border-radius: 9px;
  background: var(--oa-accent-fill);
  color: var(--oa-fg-on-accent);
  font-size: 11px;
}
.oa-settings-count[data-bad] {
  background: var(--oa-danger-fill);
}
.oa-settings-gearMark {
  position: absolute;
  inset-block-start: 3px;
  inset-inline-end: 3px;
}
.oa-settings-none {
  margin: 0;
  padding: 18px 10px;
  overflow-wrap: anywhere;
  color: var(--oa-alias-label-secondary);
}
.oa-settings-main {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}
.oa-settings-head {
  display: flex;
  flex: none;
  align-items: center;
  height: 54px;
  padding-inline: calc(var(--settings-page-inset) - 8px);
}
.oa-settings-head:has(> .oa-settings-title) {
  align-items: flex-start;
  box-sizing: border-box;
  height: 88px;
  padding: 24px var(--settings-page-inset) 0;
}
.oa-settings-title {
  margin: 0;
  overflow: hidden;
  font-weight: 600;
  font-size: calc(24px + var(--oa-shell-font-delta));
  line-height: calc(32px + var(--oa-shell-font-delta));
  letter-spacing: -.025em;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.oa-settings-path {
  display: flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
  margin: 0;
  padding: 0;
  list-style: none;
  color: var(--oa-alias-label-secondary);
  font-size: calc(14px + var(--oa-shell-font-delta));
  white-space: nowrap;
}
.oa-settings-path li {
  display: flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
}
.oa-settings-path li > svg {
  flex: none;
  color: var(--oa-alias-label-tertiary);
}
.oa-settings-path li > span,
.oa-settings-path li > button {
  height: 32px;
  padding: 0 8px;
  overflow: hidden;
  border-radius: 7px;
  line-height: 32px;
  text-overflow: ellipsis;
}
.oa-settings-path li[aria-current] {
  color: var(--oa-alias-label-primary);
  font-weight: 600;
}
.oa-settings-content {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 2px max(var(--settings-page-inset), calc((100% - 896px) / 2)) 40px;
}
.oa-settings-extra:has(section) {
  margin-top: 32px;
}
@media (hover: hover) {
  .oa-settings-panel .oa-settings-back:hover,
  .oa-settings-path li > button:hover {
    background: var(--oa-alias-bg-overlay);
    color: var(--oa-alias-label-primary);
  }
  .oa-settings-field button:hover,
  .oa-settings-row:hover:not([aria-selected="true"]),
  .oa-settings-row[aria-expanded] .oa-settings-arrow:hover {
    background: var(--oa-alias-interactive-bg-hover);
  }
}
@media (width < 900px) {
  .oa-settings-panel {
    --settings-nav-width: 52px;
    --settings-page-inset: 16px;
    width: calc(100vw - 24px);
    height: calc(100vh - 70px);
  }
  .oa-settings-nav {
    padding: 10px 8px;
  }
  .oa-settings-field,
  .oa-settings-back span,
  .oa-settings-arrow,
  .oa-settings-name,
  .oa-settings-row[aria-level="3"] {
    display: none;
  }
  .oa-settings-panel .oa-settings-back,
  .oa-settings-row[aria-level="2"] {
    justify-content: center;
    padding: 0;
  }
  .oa-settings-tree {
    margin-inline-end: 0;
    scrollbar-gutter: auto;
  }
  .oa-settings-row[aria-level="1"],
  .oa-settings-row[aria-level="1"]:first-child {
    height: 14px;
    margin: 0;
    background: none;
    pointer-events: none;
  }
  .oa-settings-row[aria-level="1"]:has(.oa-settings-host) {
    justify-content: center;
    height: 34px;
    margin-top: 8px;
    padding: 0;
  }
  .oa-settings-host {
    margin: 0;
    padding: 0;
    pointer-events: auto;
  }
  .oa-settings-icon {
    margin: 0;
  }
  .oa-settings-row {
    position: relative;
  }
  .oa-settings-mark {
    position: absolute;
    inset-block-start: 4px;
    inset-inline-end: 4px;
    margin: 0;
  }
  .oa-settings-count {
    position: absolute;
    inset-block-start: 4px;
    inset-inline-end: 4px;
    min-width: 0;
    width: 7px;
    height: 7px;
    margin: 0;
    padding: 0;
    font-size: 0;
  }
  .oa-settings-row[data-holds-current]:not([aria-level="1"]) {
    background: var(--oa-alias-bg-overlay);
  }
}


.oa-design-page {
  display: grid;
  grid-template-columns: 206px minmax(0, 1fr);
  gap: 20px;
  height: calc(100% + 26px);
  min-height: 560px;
  margin-bottom: -26px;
}
.oa-design-page[data-locked] {
  opacity: .5;
}
.oa-design-canvases,
.oa-design-design {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}
.oa-design-design > * {
  flex: none;
}
.oa-design-design > :first-child {
  min-height: 46px;
  margin: 0 0 9px;
}
.oa-design-design .oa-design-mode > * {
  margin-top: 0;
}
.oa-design-canvases h4 {
  margin: 14px 0 5px 10px;
  color: var(--oa-alias-label-secondary);
  font-weight: 400;
  font-size: calc(12px + var(--oa-shell-font-delta));
}
.oa-design-canvases p {
  margin: 12px 10px 0;
  color: var(--oa-alias-label-secondary);
  font-size: calc(12px + var(--oa-shell-font-delta));
}
.oa-design-find {
  margin-bottom: 5px;
}
.oa-design-list {
  min-height: 0;
  overflow-y: auto;
}
.oa-design-row.oa-design-row {
  display: grid;
  flex: none;
  grid-template-columns: 20px minmax(0, 1fr);
  gap: 10px;
  align-items: center;
  box-sizing: border-box;
  width: 100%;
  min-height: 46px;
  padding: 5px 10px;
  border-radius: 9px;
}
.oa-design-row[aria-current="true"] {
  background: var(--oa-alias-bg-overlay);
}
.oa-design-row[data-default] {
  border: 1px solid var(--oa-border);
  background: var(--oa-bg-group);
}
.oa-design-row[data-default][aria-current="true"] {
  border-color: var(--oa-tone-primary);
  background: var(--oa-alias-appearance-selected-fill);
}
.oa-design-default {
  display: grid;
  place-items: center;
  box-sizing: border-box;
  width: 18px;
  height: 18px;
  border: 1.5px dashed currentColor;
  border-radius: 5px;
  color: var(--oa-alias-label-secondary);
}
.oa-design-words {
  min-width: 0;
}
.oa-design-name {
  display: flex;
  align-items: center;
  gap: 7px;
  line-height: 18px;
}
.oa-design-name > span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.oa-design-name em {
  flex: none;
  color: var(--oa-specific-request-label);
  font-style: normal;
  font-size: calc(11px + var(--oa-shell-font-delta));
}
.oa-design-row small {
  display: block;
  overflow: hidden;
  color: var(--oa-alias-label-secondary);
  font-size: calc(11.5px + var(--oa-shell-font-delta));
  line-height: calc(16px + var(--oa-shell-font-delta));
  text-overflow: ellipsis;
  white-space: nowrap;
}
.oa-design-row small i {
  display: inline-block;
  margin: 0 5px 1px 2px;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  corner-shape: round;
  background: var(--oa-tone-primary);
}
.oa-design-question {
  display: grid;
  gap: 8px;
  margin-top: 20px;
}
.oa-design-question p {
  margin: 0;
}
.oa-design-question p:first-of-type {
  margin-top: 12px;
}
.oa-design-question p,
.oa-design-question strong {
  color: var(--oa-alias-label-primary);
}
.oa-design-question p:last-child {
  color: var(--oa-alias-label-secondary);
}
.oa-design-question strong {
  font-weight: 600;
}
@media (hover: hover) {
  .oa-design-row:hover:not([aria-current="true"]) {
    background: var(--oa-alias-interactive-bg-hover);
  }
}
@media (width < 900px) {
  .oa-design-page {
    grid-template-columns: 172px minmax(0, 1fr);
    gap: 14px;
  }
}
`
