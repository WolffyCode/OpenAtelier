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
  --bar-bottom-padding: max(0px, var(--oa-bar-gap) - var(--oa-bar-bottom));
  padding-bottom: var(--bar-bottom-padding);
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
.oa-gearMark {
  flex: none;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  corner-shape: round;
  background: var(--oa-focus-ring);
  position: absolute;
  inset-block-start: 3px;
  inset-inline-end: 3px;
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
@property --oa-held-dx { syntax: '<length>'; inherits: false; initial-value: 0px; }
@property --oa-held-dy { syntax: '<length>'; inherits: false; initial-value: 0px; }
.oa-bar-lifted {
  /* Include the rotated corners even while the offset is changing direction. */
  --inset: 18px;
  left: clamp(var(--inset), var(--held-x) + var(--oa-held-dx), 100vw - var(--inset));
  top: clamp(var(--inset), var(--held-y) + var(--oa-held-dy), 100vh - var(--inset));
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border-radius: 8px;
  background: var(--oa-card-head-bg);
  box-shadow: 0 0 0 1px var(--oa-tone-primary), 0 10px 24px rgba(0, 0, 0, 0.6);
  color: var(--oa-alias-menu-icon);
  transform: translate(-50%, -50%) rotate(-4deg);
  transition: --oa-held-dx .12s, --oa-held-dy .12s;
}
/* Beside the pointer over a bar, or it would cover the place the button lands in. */
.oa-bar-lifted[data-over='top'] { --oa-held-dy: 30px; }
.oa-bar-lifted[data-over='bottom'] { --oa-held-dy: -30px; }
.oa-bar-lifted[data-over='left'] { --oa-held-dx: 30px; }
.oa-bar-lifted[data-over='right'] { --oa-held-dx: -30px; }
/* The place a dragged button would land in, as large as the button is there. */
.oa-bar-slot {
  box-sizing: border-box;
  display: flex;
  flex: none;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-width: var(--oa-bar-button);
  height: var(--oa-bar-button);
  position: relative;
  border-radius: 6px;
  background: color-mix(in srgb, var(--oa-tone-primary) 16%, transparent);
  color: var(--oa-fg-on-selected-muted);
  font-size: var(--oa-shell-font-size);
  pointer-events: none;
}
.oa-bar-slot::before {
  content: '';
  position: absolute;
  inset: 0;
  border: 1.5px dashed var(--oa-tone-primary);
  border-radius: inherit;
}
.oa-bar-slot > * { opacity: 0.75; }
.oa-bar-slot:has(.oa-cv-name) { padding: 0 8px; }
/* Extend the frame 2px beyond both ends of the button track, not into the slots. */
.oa-bar-dropFrame > span {
  position: absolute;
  inset: 4px -2px;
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
.oa-bar-dropFrame:is(.oa-bar-left, .oa-bar-right) > span {
  inset: -2px 2px calc(var(--bar-bottom-padding) - 2px);
  writing-mode: vertical-rl;
}
/* An empty bottom bar has a frame but reserves no space on the button tracks. */
.oa-bars:has(> .oa-bar-bottom.oa-bar-dropFrame:not([data-on]))
  > .oa-bar-dropFrame:is(.oa-bar-left, .oa-bar-right):not(:has(.oa-bar-end > .oa-bar-slot)) > span {
  bottom: calc(2 * var(--oa-bar-row) - 2px);
}
/* A side slot at the foot still lands in the corner. Give it that end of the bottom frame. */
.oa-bars:has(> .oa-bar-left .oa-bar-end > .oa-bar-slot) > .oa-bar-bottom.oa-bar-dropFrame > span {
  left: calc(2 * var(--oa-bar-column));
}
.oa-bars:has(> .oa-bar-right .oa-bar-end > .oa-bar-slot) > .oa-bar-bottom.oa-bar-dropFrame > span {
  right: calc(2 * var(--oa-bar-column));
}
.oa-bar-dropFrame[data-on] > span {
  border-color: var(--oa-tone-primary);
  background: color-mix(in srgb, var(--oa-tone-primary) 10%, transparent);
  box-shadow: 0 0 18px -4px color-mix(in srgb, var(--oa-tone-primary) 60%, transparent);
  color: var(--oa-fg-on-selected-muted);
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
  gap: 6px;
  height: var(--oa-bar-button);
  padding: 0 8px;
  border: 0;
  border-radius: 6px;
  background: none;
  color: var(--v-canvas-button-text);
  font: inherit;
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
.oa-cv-button > svg { color: var(--v-canvas-button-arrow); }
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
.oa-bar-slot:not(:has(.oa-cv-name)) > .oa-cv-buttonDot,
[data-oa-bar-icon-button] > .oa-cv-buttonDot {
  position: absolute;
  top: 2px;
  right: 2px;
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
@media (hover: hover) {
  .oa-cv-row:hover .oa-cv-more { display: grid; }
  .oa-cv-row:hover .oa-cv-check,
  .oa-cv-row:hover .oa-cv-rowDot { display: none; }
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


/* A number drawn as one of the bar's line icons. */
.oa-zoom-number {
  box-sizing: border-box;
  width: 100%;
  height: 18px;
  border: 1px solid currentcolor;
  border-radius: 4.5px;
  font-size: 10.5px;
  font-weight: 600;
  line-height: 16px;
  text-align: center;
  font-variant-numeric: tabular-nums;
}
.oa-bars [data-oa-bar-icon-button][aria-expanded='true'] { background: var(--oa-alias-interactive-bg-active); }
.oa-bars [data-oa-bar-icon-button][data-locked] { color: var(--oa-alias-label-tertiary); }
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
  flex: 1;
  min-width: 0;
  padding: 0;
  border: 0;
  outline: none;
  background: transparent;
  font: inherit;
  text-align: center;
  user-select: text;
  color: var(--oa-alias-label-primary);
  font-variant-numeric: tabular-nums;
}
@media (hover: hover) {
  .oa-zoom-step:not(:disabled):hover { background: var(--oa-alias-interactive-bg-hover); }
}
.oa-zoom-step:not(:disabled):active { background: var(--oa-alias-interactive-bg-active); }
.oa-zoom-value:focus { box-shadow: inset 0 0 0 1px var(--oa-focus-ring), 0 0 0 3px color-mix(in srgb, var(--oa-focus-ring) 25%, transparent); }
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


.oa-notice-center {
  max-height: calc(100vh - 56px);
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

`
