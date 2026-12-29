/** Screen geometry and theme tokens from the original OpenAtelier canvas at 02b04ff145. */
export const stageStyle = `
@property --oa-canvas-color {
  syntax: '<color>';
  inherits: true;
  initial-value: transparent;
}
@scope (.oa-surface) to ([data-oa-content]) {

.stage {
  --oa-head-height: 38px;
  --oa-canvas-glow: radial-gradient(
    var(--oa-canvas-glow-size) at var(--oa-canvas-icon-x, 0px) 0,
    color-mix(in srgb, var(--oa-canvas-color) var(--oa-canvas-glow-strength), transparent),
    transparent
  );

  position: absolute;
  inset: 0;

  overflow: clip;
  background-size: 100% 100%;
  transition: --oa-canvas-color 220ms cubic-bezier(0.2, 0, 0, 1);
  user-select: none;
}

@media (prefers-reduced-motion: reduce) {
  .stage {
    transition: none;
  }
}

.dots {
  position: absolute;
  background-image: radial-gradient(circle at center, var(--oa-canvas-dot, transparent) 1px, transparent 1.2px);
  opacity: 0;
  pointer-events: none;
  will-change: transform, opacity;
}

.stage[data-arranging] .dots {
  opacity: 1;
}

.clipped {
  position: absolute;
  inset: 0;
  pointer-events: none;
  overflow: clip;
}

.stage[data-oa-maximized] > .clipped {
  clip-path: none;
}

.stage[data-chord-held],
.stage[data-chord-held] * {
  cursor: grab;
}

.stage[data-panning],
.stage[data-panning] * {
  cursor: grabbing;
  user-select: none;
}

.transient {
  display: contents;
}

.underCards {
  position: absolute;
  inset: 0;
  pointer-events: none;
}

.overCards {
  position: absolute;
  inset: 0;
  pointer-events: none;
}

.world {
  position: absolute;
  left: 0;
  top: 0;
  transform-origin: 0 0;
  will-change: transform;
  pointer-events: auto;
}
.map-minimap {
  position: absolute;
  z-index: 3;
  border-radius: 8px;
  background: color-mix(in srgb, var(--oa-alias-bg-layer-1) 94%, transparent);
  box-shadow: var(--oa-shadow-float);
  pointer-events: none;
  animation: minimapIn 120ms cubic-bezier(0.2, 0, 0, 1);
}

.map-minimap::after {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: inherit;
  box-shadow: var(--oa-card-rim);
  pointer-events: none;
}

.map-minimap[data-oa-minimap='fading'] {
  opacity: 0;
  transition: opacity 300ms cubic-bezier(0.2, 0, 0, 1);
}

@keyframes minimapIn {
  from {
    opacity: 0;
  }
}

.map-map {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}

.map-card {
  fill: var(--oa-alias-label-caption);
  fill-opacity: 0.45;
  rx: var(--oa-minimap-radius);
}

.map-card[data-oa-minimap-card='focused'] {
  fill-opacity: 0.75;
  stroke: var(--oa-tone-primary);
  stroke-width: 1px;
}

.map-pointed {
  fill: var(--oa-hue-sky);
  stroke: color-mix(in srgb, var(--oa-hue-sky) 30%, transparent);
  stroke-width: 2px;
}

.map-view {
  fill: color-mix(in srgb, var(--oa-tone-primary) 12%, transparent);
  stroke: var(--oa-tone-primary);
  stroke-width: 1.2px;
}

@media (prefers-reduced-motion: reduce) {
  .map-minimap {
    animation: none;
  }

  .map-minimap[data-oa-minimap='fading'] {
    transition: none;
  }
}
.edge-layer {
  position: absolute;
  inset: 0;
  z-index: 35;
  pointer-events: none;
}

.edge-dot,
.edge-strip {
  --oa-edge-dot: var(--oa-unread);
  position: absolute;
  border: 0;
  font: inherit;
  pointer-events: auto;
  cursor: pointer;
}

.edge-dot[data-level='action'],
.edge-strip[data-level='action'] { --oa-edge-dot: var(--oa-attention); }

.edge-dot {
  width: 8px;
  height: 8px;
  padding: 0;
  border-radius: 50%;
  corner-shape: round;
  background: var(--oa-edge-dot);
  box-shadow:
    0 0 0 3px color-mix(in srgb, var(--oa-edge-dot) 24%, transparent),
    0 0 12px color-mix(in srgb, var(--oa-edge-dot) 70%, transparent);
  transform: translate(-50%, -50%);
}

.edge-dot[data-count] {
  width: 18px;
  height: 18px;
  color: var(--oa-fg-on-tone);
  font-size: calc(10px + var(--oa-shell-font-delta));
  font-weight: 700;
  line-height: calc(18px + var(--oa-shell-font-delta));
  text-align: center;
}

.edge-dot[data-count][data-level='action'] { color: var(--oa-fg-on-attention); }

.edge-strip {
  display: flex;
  align-items: center;
  gap: 7px;
  height: 30px;
  box-sizing: border-box;
  padding: 0 10px;
  background: var(--oa-menu-surface-fill);
  box-shadow: inset 0 0 0 1px var(--oa-border-popup), var(--oa-shadow-popup);
  color: var(--oa-alias-label-tertiary);
  font-size: calc(12px + var(--oa-shell-font-delta));
  white-space: nowrap;
}

.edge-strip[data-side='right'] { border-radius: 8px 0 0 8px; transform: translate(-100%, -50%); }
.edge-strip[data-side='left'] { border-radius: 0 8px 8px 0; transform: translateY(-50%); }
.edge-strip[data-side='top'] { border-radius: 0 0 8px 8px; transform: translateX(-50%); }
.edge-strip[data-side='bottom'] { border-radius: 8px 8px 0 0; transform: translate(-50%, -100%); }

.edge-stripDot {
  flex: none;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  corner-shape: round;
  background: var(--oa-edge-dot);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--oa-edge-dot) 22%, transparent);
}

.edge-name { color: var(--oa-alias-label-primary); }

.edge-word { color: var(--oa-alias-label-tertiary); }

.edge-strip > svg {
  flex: none;
  color: var(--oa-alias-menu-icon);
}
.link-button {
  position: relative;
}

.link-button[aria-expanded='true'] {
  background: var(--oa-alias-interactive-bg-active);
}

.link-count {
  position: absolute;
  top: 0;
  right: -1px;
  min-width: 13px;
  height: 13px;
  padding: 0 3px;
  border-radius: 7px;
  background: var(--oa-badge-bg);
  box-shadow: 0 0 0 1.5px var(--oa-notice-tail);
  color: var(--oa-badge-fg);
  font-size: calc(9px + var(--oa-shell-font-delta));
  font-weight: 700;
  line-height: calc(13px + var(--oa-shell-font-delta));
  text-align: center;
  pointer-events: none;
}

.link-panel,
.link-panel * {
  box-sizing: border-box;
}

.link-panel {
  position: fixed;
  z-index: 40;
  display: flex;
  flex-direction: column;
  border-radius: 8px;
  background: var(--oa-alias-bg-layer-2);
  box-shadow: inset 0 0 0 1px var(--oa-border-popup), var(--oa-shadow-popup);
  color: var(--oa-alias-label-primary-dimmed);
  font-size: calc(12.5px + var(--oa-shell-font-delta));
  user-select: none;
}

.link-beak {
  position: absolute;
  width: 11px;
  height: 11px;
  margin-left: -5.5px;
  background: var(--oa-alias-bg-layer-2);
  transform: rotate(45deg);
}

.link-beak[data-side='below'] {
  top: -6px;
  box-shadow: -1px -1px 0 var(--oa-border-popup);
}

.link-beak[data-side='above'] {
  bottom: -6px;
  box-shadow: 1px 1px 0 var(--oa-border-popup);
}

.link-header {
  display: flex;
  flex: none;
  gap: 7px;
  align-items: center;
  height: 36px;
  padding: 0 6px 0 12px;
  border-bottom: 1px solid var(--oa-border-popup);
  white-space: nowrap;
}

.link-header b {
  color: var(--oa-alias-label-primary);
}

.link-source {
  display: inline-flex;
  gap: 6px;
  align-items: center;
  min-width: 0;
  margin-left: 4px;
  overflow: hidden;
  color: var(--oa-alias-label-secondary);
  text-overflow: ellipsis;
}

.link-spacer {
  flex: 1;
}

.link-headerButton {
  display: grid;
  flex: none;
  place-items: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: 0;
  border-radius: 5px;
  background: none;
  color: var(--oa-alias-label-tertiary);
  font: inherit;
  font-size: calc(12px + var(--oa-shell-font-delta));
}

@media (hover: hover) {
  .link-headerButton:hover,
  .link-row:hover,
  .link-option:not([aria-disabled='true']):hover,
  .link-chip:hover {
    background: var(--oa-alias-interactive-bg-hover);
  }
}

.link-list {
  flex: 1 1 auto;
  min-height: 0;
  padding: 4px 5px;
  overflow-y: auto;

  --oa-scrollbar-thumb: var(--oa-alias-scrollbar-bg-l2);
  --oa-scrollbar-thumb-hover: var(--oa-alias-scrollbar-hover-l2);
}

.link-row {
  display: flex;
  gap: 6px;
  align-items: center;
  width: 100%;
  padding: 0 6px;
  border: 0;
  border-radius: 5px;
  background: none;
  color: inherit;
  font: inherit;
  text-align: left;
  white-space: nowrap;
}

.link-tabRow {
  height: 30px;
  color: var(--oa-alias-label-primary);
  font-weight: 600;
}

.link-tabRow[data-linking='false'] {
  color: var(--oa-alias-label-tertiary);
  font-weight: 400;
}

.link-chevron {
  flex: none;
  color: var(--oa-alias-label-tertiary);
}

.link-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.link-current {
  height: 16px;
  padding: 0 5px;
  border-radius: 4px;
  background: var(--oa-badge-bg);
  color: var(--oa-alias-label-secondary);
  font-size: calc(10.5px + var(--oa-shell-font-delta));
  font-weight: 500;
  line-height: calc(16px + var(--oa-shell-font-delta));
}

.link-end {
  display: flex;
  flex: none;
  gap: 4px;
  align-items: center;
  margin-left: auto;
  color: var(--oa-alias-label-tertiary);
  font-size: calc(12px + var(--oa-shell-font-delta));
  font-weight: 400;
}

.link-reset {
  padding: 0 4px;
  border: 0;
  border-radius: 4px;
  background: none;
  color: var(--oa-alias-label-tertiary);
  font: inherit;
}

.link-dot {
  flex: none;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  corner-shape: round;
  background: var(--link-color);
}

.link-scene {
  height: 28px;
  padding-left: 22px;
}

.link-scene[data-shown='false'] {
  opacity: 0.5;
}

.link-summary {
  min-width: 0;
  margin-left: auto;
  overflow: hidden;
  color: var(--oa-alias-label-tertiary);
  font-size: calc(12px + var(--oa-shell-font-delta));
  text-overflow: ellipsis;
}

.link-option {
  gap: 8px;
  height: 28px;
  padding: 0 8px 0 42px;
  color: var(--oa-alias-label-secondary);
}

.link-option[aria-checked='true'] {
  background: var(--oa-alias-interactive-bg-hover);
  color: var(--oa-alias-label-on-color);
  font-weight: 600;
}

.link-option[aria-disabled='true'] {
  opacity: 0.42;
}

.link-radio {
  flex: none;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  corner-shape: round;
  box-shadow: inset 0 0 0 1.5px var(--oa-border-strong);
}

.link-option[aria-checked='true'] .link-radio {
  box-shadow: inset 0 0 0 4px var(--oa-tone-primary);
}

.link-factory {
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  corner-shape: round;
  box-shadow: inset 0 0 0 1.5px var(--oa-alias-label-caption);
}

.link-state {
  display: flex;
  gap: 4px;
  align-items: center;
  padding: 0 8px 4px 62px;
  color: var(--oa-alias-label-tertiary);
  font-size: calc(12px + var(--oa-shell-font-delta));
  white-space: nowrap;
}

.link-state strong {
  min-width: 0;
  overflow: hidden;
  color: var(--oa-alias-label-primary-dimmed);
  font-weight: 400;
  text-overflow: ellipsis;
}

.link-link {
  padding: 0;
  border: 0;
  background: none;
  color: var(--oa-action-text);
  font: inherit;
}

.link-mates {
  padding: 0 8px 4px 62px;
}

.link-matesTitle {
  margin: 2px 0;
  color: var(--oa-alias-label-caption);
  font-size: calc(11.5px + var(--oa-shell-font-delta));
  white-space: nowrap;
}

.link-mate {
  display: flex;
  gap: 7px;
  align-items: center;
  width: 100%;
  height: 24px;
  padding: 0;
  border: 0;
  background: none;
  color: var(--oa-alias-label-primary-dimmed);
  font: inherit;
  font-size: calc(12px + var(--oa-shell-font-delta));
  text-align: left;
  white-space: nowrap;
}

.link-mate[data-more] {
  color: var(--oa-alias-label-tertiary);
}

.link-checkbox {
  display: grid;
  flex: none;
  place-items: center;
  width: 13px;
  height: 13px;
  border-radius: 3px;
  box-shadow: inset 0 0 0 1.5px var(--oa-border-strong);
}

.link-mate[aria-checked='true'] .link-checkbox {
  background: var(--oa-tone-primary);
  box-shadow: none;
}

.link-mate[aria-checked='true'] .link-checkbox::after {
  width: 7px;
  height: 4px;
  border: 1.6px solid var(--oa-fg-on-tone);
  border-top: 0;
  border-right: 0;
  transform: rotate(-45deg) translate(1px, -1px);
  content: '';
}

.link-now {
  margin-left: auto;
  color: var(--oa-alias-label-caption);
}

.link-warn {
  display: flex;
  gap: 8px;
  align-items: center;
  margin: 2px 8px 4px 42px;
  padding: 5px 8px;
  border-radius: 5px;
  background: var(--oa-attention-bg);
  color: var(--oa-attention-fg);
  font-size: calc(12px + var(--oa-shell-font-delta));
  white-space: nowrap;
}

.link-warn .link-link {
  margin-left: auto;
}

.link-footer {
  display: flex;
  flex: none;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
  padding: 8px 10px;
  border-top: 1px solid var(--oa-border-popup);
  color: var(--oa-alias-label-tertiary);
  font-size: calc(12px + var(--oa-shell-font-delta));
}

.link-chip {
  display: inline-flex;
  gap: 6px;
  align-items: center;
  height: 22px;
  padding: 0 8px;
  border: 0;
  border-radius: 11px;
  background: var(--oa-alias-card-fill);
  box-shadow: inset 0 0 0 1px var(--oa-border-strong);
  color: var(--oa-alias-label-primary-dimmed);
  font: inherit;
  white-space: nowrap;
}

.link-pickChip {
  position: absolute;
  z-index: 6;
  top: 48px;
  right: 14px;
  display: inline-flex;
  gap: 6px;
  align-items: center;
  height: 24px;
  padding: 0 10px;
  border-radius: 12px;
  background: var(--link-color);
  box-shadow: var(--oa-shadow-popup);
  color: var(--oa-alias-bg-layer-1);
  font-size: calc(12px + var(--oa-shell-font-delta));
  font-weight: 600;
  pointer-events: none;
}

.link-pickStrip {
  position: absolute;
  top: calc(var(--oa-bar-top, 0px) + 4px);
  left: 50%;
  z-index: 40;
  display: flex;
  gap: 12px;
  align-items: center;
  height: 32px;
  padding: 0 12px;
  border-radius: 8px;
  background: var(--oa-alias-bg-layer-2);
  box-shadow: inset 0 0 0 1px var(--oa-border-popup), var(--oa-shadow-popup);
  color: var(--oa-alias-label-primary);
  font-size: calc(12.5px + var(--oa-shell-font-delta));
  white-space: nowrap;
  translate: -50% 0;
  pointer-events: none;
  animation: pick-strip-shake 240ms ease-in-out;
}

.link-pickStrip span {
  color: var(--oa-alias-label-tertiary);
}

@keyframes pick-strip-shake {
  25% { transform: translateX(-4px); }
  75% { transform: translateX(4px); }
}

@media (prefers-reduced-motion: reduce) {
  .link-pickStrip {
    animation: none;
  }
}

.link-lines,
.link-linesOverCards {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  overflow: visible;
  pointer-events: none;
}

.link-linesOverCards {
  --link-line-over-card-share: 0.45;
}

.link-linesOverCards > g {
  opacity: var(--link-line-over-card-share);
}

.link-cardCover {
  rx: calc(var(--oa-radius-island) * var(--card-zoom));
}

.link-linePath {
  fill: none;
  stroke: var(--link-color);
  stroke-dasharray: 6 5;
  stroke-linecap: round;
  stroke-width: 1.5;
}

[data-selected] > .link-linePath {
  stroke-width: 2;
  filter: drop-shadow(0 0 4px var(--link-color));
  animation: link-flow 1.2s linear infinite;
}

@keyframes link-flow {
  to {
    stroke-dashoffset: -22;
  }
}

@media (prefers-reduced-motion: reduce) {
  [data-selected] > .link-linePath {
    animation: none;
  }
}

.link-lineHit {
  fill: none;
  stroke: transparent;
  stroke-width: 12;
  cursor: pointer;
  pointer-events: stroke;
}

.link-lineEnd {
  fill: var(--link-color);
}

.link-lineTip {
  position: absolute;
  z-index: 46;
  padding: 5px 9px;
  border-radius: 6px;
  background: var(--oa-alias-tooltip-bg);
  box-shadow: inset 0 0 0 1px var(--oa-border-tooltip), var(--oa-shadow-popup);
  color: var(--oa-alias-label-primary-dimmed);
  font-size: calc(12px + var(--oa-shell-font-delta));
  white-space: nowrap;
  pointer-events: none;
}

.link-lineTip small {
  display: block;
  color: var(--oa-alias-label-tertiary);
  font-size: calc(11.5px + var(--oa-shell-font-delta));
}

.link-lineBar {
  position: absolute;
  z-index: 45;
  display: flex;
  gap: 2px;
  align-items: center;
  height: 30px;
  padding: 0 4px;
  border-radius: 7px;
  background: var(--oa-alias-bg-layer-2);
  box-shadow: inset 0 0 0 1px var(--oa-border-popup), var(--oa-shadow-popup);
  font-size: calc(12px + var(--oa-shell-font-delta));
  white-space: nowrap;
  transform: translateX(-50%);
}

.link-lineBarItem {
  display: inline-flex;
  gap: 6px;
  align-items: center;
  height: 24px;
  padding: 0 8px;
  border: 0;
  border-radius: 5px;
  background: none;
  color: var(--oa-alias-label-primary-dimmed);
  font: inherit;
}

.link-lineBarSeparator {
  width: 1px;
  height: 14px;
  background: var(--oa-border-popup);
}

.link-lineCut {
  color: var(--oa-alias-state-error-primary);
}

@media (hover: hover) {
  button.link-lineBarItem:hover {
    background: var(--oa-alias-interactive-bg-hover);
  }
}

.link-pickLines {
  position: fixed;
  inset: 0;
  z-index: 39;
  width: 100%;
  height: 100%;
  overflow: visible;
  pointer-events: none;
}

.link-linePreview {
  fill: none;
  stroke: var(--link-color);
  stroke-dasharray: 3 5;
  stroke-linecap: round;
  stroke-width: 1.5;
  opacity: 0.9;
}

.link-arrival {
  position: absolute;
  inset: 0;
  z-index: 5;
  border-radius: inherit;
  box-shadow:
    0 0 0 1.5px var(--link-color),
    0 0 0 5px color-mix(in srgb, var(--link-color) 16%, transparent),
    0 0 40px -6px color-mix(in srgb, var(--link-color) 45%, transparent);

  clip-path: inset(-8px round calc(var(--oa-radius-island) + 8px));
  pointer-events: none;
  animation-name: linkArrival;
  animation-timing-function: var(--oa-ease);
  animation-fill-mode: forwards;
}

@keyframes linkArrival {
  0%,
  60% { opacity: 1; }
  100% { opacity: 0; }
}

@media (prefers-reduced-motion: reduce) {
  .link-arrival { animation-timing-function: steps(1, end); }
}

.link-openChooser {
  position: fixed;
  z-index: 47;
  display: flex;
  overflow: auto;
}
}
`
