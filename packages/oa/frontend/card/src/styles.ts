/** Screen geometry and theme tokens from the original OpenAtelier canvas at 02b04ff145. */
export const cardStyle = `
@property --oa-fade-top {
  syntax: '<length>';
  inherits: false;
  initial-value: 0px;
}
@property --oa-fade-bottom {
  syntax: '<length>';
  inherits: false;
  initial-value: 0px;
}
@property --oa-flow-tail {
  syntax: '<color>';
  inherits: false;
  initial-value: transparent;
}
@property --oa-flow-middle {
  syntax: '<color>';
  inherits: false;
  initial-value: transparent;
}
@property --oa-flow-body {
  syntax: '<color>';
  inherits: false;
  initial-value: transparent;
}
@property --oa-flow-head {
  syntax: '<color>';
  inherits: false;
  initial-value: transparent;
}
@scope (.oa-surface) to ([data-oa-content]) {
[hidden] { display: none !important; }
.metrics {
  --v-head-tab-hover: color-mix(in srgb, var(--oa-alias-label-on-color) 4.5%, transparent);
  --v-head-muted: var(--oa-alias-label-tertiary);
  --v-head-body: var(--oa-alias-bg-layer-1);
  --v-head-strip: var(--oa-card-strip);
  --v-head-tab: 28px;
  --v-head-gap: 2px;
  --v-head-button: 26px;
  --v-head-add-gap: 6px;
  --v-head-selected-max: 150px;
  --v-head-tight-inset: 5px;
  --v-head-tight-gap: 3px;
  --v-head-blank: 24px;
  --v-head-inset: 6px;
  --v-head-fade: 20px;
  --v-head-reveal: 120ms;
}

.cardHead {
  position: relative;
  background: var(--v-head-strip);
}

.cardHead::after {
  content: '';
  position: absolute;
  inset: auto 0 0;
  z-index: 3;
  height: 1px;
  background: var(--oa-card-head-line);
  pointer-events: none;
}

.cardTab {
  align-self: center;
  height: var(--v-head-tab);
  border-radius: 6px;
}

.shownCardTab {
  background: var(--oa-tab-inactive-fill);
  box-shadow: inset 0 0 0 1px var(--oa-tab-inactive-stroke);
  color: var(--oa-alias-label-primary);
  font-weight: 600;
}

[data-focused] .shownCardTab {
  background: var(--oa-tab-selected-fill);
  box-shadow: inset 0 0 0 1px var(--oa-tab-selected-stroke);
  color: var(--oa-fg-on-selected);
}

.metrics {

  --v-window-row: 40px;
  --v-window-end: 8px;
}

.tile {
  display: grid;
  flex: none;
  place-items: center;
  color: var(--oa-plugin-color);
  background:
    radial-gradient(70% 60% at 50% 30%, color-mix(in srgb, var(--oa-plugin-color) 16%, transparent), transparent),
    var(--oa-card-head-bg);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, .18),
    inset 0 0 0 1px color-mix(in srgb, var(--oa-plugin-color) 38%, transparent),
    0 1px 0 #111214,
    0 6px 14px -6px rgba(0, 0, 0, .7);
}

.card {

  --oa-alias-bg-base: var(--oa-alias-bg-layer-1);
  position: absolute;
  display: flex;
  flex-direction: column;
  border-radius: var(--oa-radius-island);
  background: var(--oa-alias-bg-layer-1);
  box-shadow: 0 0 0 1px var(--oa-card-ring), var(--oa-card-shadow);

  isolation: isolate;
  user-select: text;
}

.card:is([data-oa-face='summary'], [data-oa-face='block'], [data-maximized]) {
  overflow: clip;
  overflow-clip-margin: 8px;
}

.card::after {
  content: '';
  position: absolute;
  inset: 0;
  z-index: 3;
  border-radius: inherit;
  box-shadow: var(--oa-card-rim);
  pointer-events: none;
}

.card[data-focused] {
  box-shadow: 0 0 0 1px var(--oa-card-ring-focused), var(--oa-card-shadow-focus);
}

.card[data-focused]::after {
  box-shadow: none;
}

.card[data-dragging]::after {
  box-shadow: var(--oa-card-rim-focus);
}

.card[data-dragging] {
  box-shadow: var(--oa-card-shadow-drag);
  will-change: transform;
}

.card[data-maximized],
.card[data-maximized][data-focused] {
  border-radius: 0;
  box-shadow: none;
}

/* A pinned card must not cover the one that grows out of the canvas or goes back into it. */
.card:is([data-maximized], [data-resizing]) {
  z-index: 2000000 !important;
}

/* The cards under a maximized one keep their layout. Taken out of the page, all of them would be laid out again on the way back. */
.card[data-covered] {
  content-visibility: hidden;
  pointer-events: none;
}

.card[data-maximized]::after {
  box-shadow: none;
}

.card[data-maximized] > .head {

  container-name: card-head;
  border-radius: 0;
  --actions-width: calc(3 * var(--v-head-button) + 2 * var(--v-head-gap));
  height: var(--v-window-row);
  padding-left: var(--oa-top-row-start, 12px);
  padding-right: var(--v-window-end);
}

.card[data-maximized] .headActions {
  right: var(--v-window-end);
}

.card[data-maximized] .tabs {
  overflow: clip;
}

.card[data-maximized] .tab[aria-selected='true'] {
  flex-shrink: 1;
}

.card[data-oa-head-tucked] > .head {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  z-index: 4;
  transform: translateY(-100%);
  transition: transform 160ms var(--oa-ease);
}

.card[data-oa-head-tucked][data-oa-head-out] > .head {
  transform: none;
  box-shadow: 0 8px 24px -8px rgb(0 0 0 / 70%);
}

.windowRow {
  flex: none;
  height: 40px;
  pointer-events: none;
}

.card:not([data-oa-head-tucked]) > .windowRow {
  position: absolute;
  inset: 0 0 auto;
}

html[data-fullscreen] .windowRow {
  display: none;
}

@media (prefers-reduced-motion: reduce) {
  .card[data-oa-head-tucked] > .head { transition: none; }
}

.card[data-oa-paired]::before {
  content: '';
  position: absolute;
  inset: -5.5px;
  z-index: 3;
  border: 1.5px dashed color-mix(in srgb, var(--oa-tone-secondary) 70%, transparent);
  border-radius: 15.5px;
  pointer-events: none;
}

.card[data-oa-closing] {
  animation: cardClose 140ms cubic-bezier(0.2, 0, 0, 1) forwards;
}

@keyframes cardClose {
  to { opacity: 0; scale: 0.98; }
}

.card[data-oa-sliding] {
  transition: left 240ms cubic-bezier(0.2, 0, 0, 1), top 240ms cubic-bezier(0.2, 0, 0, 1);
}

.card[data-oa-flight] {
  transition: opacity 220ms cubic-bezier(0.2, 0, 0, 1), box-shadow 260ms cubic-bezier(0.2, 0, 0, 1);
}

.card[data-oa-flight='arriving'] {
  box-shadow: 0 0 0 1px var(--oa-card-ring), var(--oa-card-shadow);
}

.card[data-oa-flight] > .statusFlow {
  transition-duration: 1ms, 260ms;
}

.card[data-oa-flight='arriving'] > .statusFlow {
  opacity: 0;
}

.card[data-oa-flight='dimmed'] {
  opacity: 0.38;
}

.card > .head {
  outline: none;
}

.head,
.head * {
  box-sizing: border-box;
}

.card > .head,
.detachedTab > .head {
  --actions-width: calc(4 * var(--v-head-button) + 3 * var(--v-head-gap));
  display: flex;
  align-items: center;
  flex: none;
  height: var(--oa-head-height);
  padding: 0 var(--v-head-inset);
  border-radius: var(--oa-radius-island) var(--oa-radius-island) 0 0;
  overflow: hidden;
  font-size: var(--oa-shell-font-size);
  line-height: 1.5;
  cursor: default;
  user-select: none;
  touch-action: none;
  container: card-head card-controls / inline-size;
}

.title {
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  font-weight: 500;
  color: var(--oa-alias-label-secondary);
}

.syncBadge {
  flex: none;
  margin-left: -2px;
  display: inline-flex;
  align-items: center;
  gap: 3px;
  height: 18px;
  padding: 0 6px 0 4px;
  border-radius: 9px;
  font-size: calc(11px + var(--oa-shell-font-delta));
  font-weight: 500;
  line-height: calc(18px + var(--oa-shell-font-delta));
  color: var(--oa-tone-secondary);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--oa-tone-secondary) 35%, transparent);
  background: color-mix(in srgb, var(--oa-tone-secondary) 14%, transparent);
}

.icon {
  flex: none;
  display: inline-flex;
  align-items: center;
}

.tabs {
  align-self: center;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 2px;
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: none;
  position: relative;
}

.tabs[data-fade='right'] {
  mask-image: linear-gradient(90deg, #000 max(var(--selected-tab-least), 100% - 28px), transparent);
}

.tabs[data-fade='left'] {
  mask-image: linear-gradient(270deg, #000 calc(100% - 20px), transparent);
}

.tabs[data-fade='both'] {
  mask-image: linear-gradient(90deg, transparent, #000 20px, #000 calc(100% - 28px), transparent);
}

.tabs[data-crowded-out] {
  display: none;
}

.tab,
.titleTab {
  position: relative;
  display: inline-flex;
  align-items: center;
  flex: 0 1 auto;
  gap: 7px;
  padding: 0 10px 0 11px;
  white-space: nowrap;
}

.tab {
  min-width: var(--icon-tab-width);
  max-width: 220px;
  flex-shrink: 1;
}

.tab[aria-selected='false'] {
  color: var(--v-fg-muted);
}

.tab[aria-selected='true'] {
  min-width: var(--selected-tab-least);
  flex-shrink: 0;
  max-width: min(220px, 100%);
}

.titleTab {
  min-width: 0;
}

.tab[data-icon-only] {
  min-width: var(--icon-tab-width);
  width: var(--icon-tab-width);
  flex: none;
}

.tabs[data-compact] .tab[aria-selected='true'] {
  --tab-status-room: 0px;
  --tab-sync-room: 0px;
  --tab-fixed: calc(var(--tab-glyph-size) + var(--tab-close-size) + 2 * (var(--v-head-tight-inset) + var(--v-head-tight-gap)));
  min-width: max(var(--selected-tab-least), 3em + var(--tab-fixed) + var(--tab-status-room) + var(--tab-sync-room));
  flex-shrink: 1;
  max-width: min(var(--v-head-selected-max), 100%);
  gap: var(--v-head-tight-gap);
  padding: 0 var(--v-head-tight-inset);
}

.tabs[data-fill-last] .tab[aria-selected='true']:last-child {
  flex: 0 0 100%;
  max-width: 100%;
}

.tabs[data-compact] .tab[aria-selected='true']:has(> .statusChip) {
  --tab-status-room: calc(18px + var(--v-head-tight-gap));
}

.tabs[data-compact] .tab[aria-selected='true']:has(> .syncBadge) {
  --tab-sync-room: calc(var(--tab-sync-width, 0px) + var(--v-head-tight-gap));
}

.tab .title,
.titleTab .title {
  color: inherit;
  font-weight: inherit;
}

@media (hover: hover) {
  .tab[aria-selected='false']:not(:hover):has(+ .tab[aria-selected='false']:not(:hover)) {
    background: linear-gradient(var(--oa-border), var(--oa-border)) right center / 1px 14px no-repeat;
  }
}

.tab[data-icon-only] {
  padding: 0;
  justify-content: center;
}

.tab[data-icon-only] > .tabClose {
  display: none;
}

.tab[data-icon-only] > .title {
  position: absolute;
  top: 50%;
  left: 50%;
  width: 1px;
  height: 1px;
  clip-path: inset(50%);
}

.tab[data-oa-leaving] {
  min-width: 0;
  max-width: 0;
  padding: 0;
  overflow: hidden;
  opacity: 0;
}

.tabsMore {
  flex: none;
  height: 22px;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 0 5px;
  border: 0;
  border-radius: 6px;
  background: none;
  color: var(--oa-alias-label-tertiary);
  font: inherit;
  font-size: calc(12px + var(--oa-shell-font-delta));
  font-variant-numeric: tabular-nums;
  cursor: pointer;
}

@media (hover: hover) {
  .tabsMore:hover {
    background: var(--oa-alias-interactive-bg-hover);
    color: var(--oa-alias-label-primary);
  }
}

@media (hover: hover) {
  .tab[aria-selected='false']:hover {
    background: var(--v-head-tab-hover);
    color: var(--v-fg);
  }
}

.card .tab[data-menu-open][aria-selected],
.card .titleTab[data-menu-open] {
  box-shadow: inset 0 0 0 1px var(--oa-tone-primary);
}

.card .titleTab[data-menu-open] {
  background: var(--oa-alias-interactive-bg-active);
}

.cardNameField {
  box-sizing: border-box;
  flex: 1 1 auto;
  min-width: 0;
  height: 24px;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 8px;
  border-radius: 6px;
  background: var(--oa-bg-field);
  box-shadow: inset 0 0 0 1px var(--oa-tone-primary);
}

.cardNameLabel,
.cardNameDefault {
  flex: none;
  font-size: calc(11px + var(--oa-shell-font-delta));
  color: var(--oa-alias-label-caption);
  white-space: nowrap;
}

.cardNameDefault {
  max-width: 40%;
  overflow: hidden;
  text-overflow: ellipsis;
}

.cardNameInput {
  flex: 1 1 auto;
  min-width: 0;
  height: 100%;
  padding: 0;
  border: 0;
  outline: none;
  background: transparent;
  font: inherit;
  font-weight: 600;
  color: var(--oa-alias-label-primary);
}

.tabClose {
  flex: none;
  margin-left: auto;
  width: var(--tab-close-size);
  height: var(--tab-close-size);
  padding: 0;
  display: grid;
  place-items: center;
  border: 0;
  border-radius: 4px;
  background: none;
  color: var(--v-head-muted);
  font: inherit;
  line-height: 1;
  opacity: 0;
}

.tabNameField {
  min-width: 60px;
  max-width: 180px;
  height: 20px;
  box-sizing: border-box;
  field-sizing: content;
  padding: 0 4px;
  border: 1px solid var(--oa-tone-primary);
  border-radius: 4px;
  outline: none;
  background: var(--oa-bg-field);
  color: var(--oa-alias-label-primary);
  font: inherit;
}

.titleTab .tabClose,
.tabClose:focus-visible,
.tab[aria-selected='true'] .tabClose {
  opacity: 1;
}

@media (hover: hover) {
  .tab:hover .tabClose {
    opacity: 1;
  }

  .tabClose:hover {
    color: var(--v-icon);
    background: var(--oa-alias-interactive-bg-active);
  }
}

.grow {
  flex: 1;
  align-self: stretch;
}

.card[data-pinned] {
  box-shadow: var(--oa-card-shadow-pinned);
}

.headButton[aria-pressed='true'] {
  color: var(--oa-alias-link);
}

.card:is([data-merge-source], [data-dragging]) {
  transition: opacity 180ms cubic-bezier(0.2, 0, 0, 1);
}

.card[data-merge-source] {
  opacity: 0;
}

.card[data-merge-target] {
  box-shadow: 0 0 0 1.5px var(--oa-merge), var(--oa-card-shadow);
}

.card[data-merge-target] .head {
  box-shadow: inset 0 0 0 999px var(--oa-merge-bg);
}

.card[data-merge-landing],
.card[data-merge-landing] .head {
  transition: box-shadow 220ms cubic-bezier(0.2, 0, 0, 1) 110ms;
}

.tab[data-oa-tab-merging],
.titleTab[data-oa-tab-merging],
.tabsMore[data-oa-tab-merging],
.tab[data-oa-tab-merged],
.titleTab[data-oa-tab-merged],
.tabsMore[data-oa-tab-merged] {
  position: relative;
}

.tab[data-oa-tab-merging]::after,
.titleTab[data-oa-tab-merging]::after,
.tabsMore[data-oa-tab-merging]::after,
.tab[data-oa-tab-merged]::after,
.titleTab[data-oa-tab-merged]::after,
.tabsMore[data-oa-tab-merged]::after {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: inherit;
  pointer-events: none;
}

.tab[data-oa-tab-merging]::after,
.titleTab[data-oa-tab-merging]::after,
.tabsMore[data-oa-tab-merging]::after {
  box-shadow: inset 0 0 0 1.5px var(--oa-merge);
}

.tab[data-oa-tab-merged],
.titleTab[data-oa-tab-merged],
.tabsMore[data-oa-tab-merged] {
  animation: tabMergedFill 220ms cubic-bezier(0.2, 0, 0, 1) 110ms backwards;
}

.tab[data-oa-tab-merged]::after,
.titleTab[data-oa-tab-merged]::after,
.tabsMore[data-oa-tab-merged]::after {
  animation: tabMergedRing 220ms cubic-bezier(0.2, 0, 0, 1) 110ms both;
}

@keyframes tabMergedFill {
  from {
    background-color: var(--oa-merge-bg);
  }
}

@keyframes tabMergedRing {
  from {
    box-shadow: inset 0 0 0 1.5px var(--oa-merge);
  }

  to {
    box-shadow: inset 0 0 0 1.5px transparent;
  }
}

@media (prefers-reduced-motion: reduce) {
  .card[data-merge-source],
  .card[data-merge-landing],
  .card[data-merge-landing] .head {
    transition: none;
  }

  .tab[data-oa-tab-merged],
  .titleTab[data-oa-tab-merged],
  .tabsMore[data-oa-tab-merged],
  .tab[data-oa-tab-merged]::after,
  .titleTab[data-oa-tab-merged]::after,
  .tabsMore[data-oa-tab-merged]::after {
    animation: none;
  }
}

.card[data-oa-face='summary'],
.card[data-oa-face='block'] {
  background: none;
  box-shadow: none;
  overflow: visible;
}
.card[data-oa-face='summary']::after,
.card[data-oa-face='block']::after,
.card[data-oa-face='summary']::before,
.card[data-oa-face='block']::before,
.card[data-oa-face='summary'] .head,
.card[data-oa-face='block'] .head {
  display: none;
}

.contentSlot {
  display: contents;
}

.viewCover {
  position: absolute;
  inset: var(--oa-head-height) 0 0;
  z-index: 2;
  cursor: default;
}

.card[data-file-drop-target] {
  box-shadow: 0 0 0 1.5px var(--oa-merge), var(--oa-card-shadow);
}

.fileDropLabel {
  position: absolute;
  bottom: 16px;
  left: 12px;
  z-index: 3;
  display: inline-flex;
  gap: 6px;
  align-items: center;
  height: 24px;
  padding: 0 10px;
  border-radius: 12px;
  background: var(--oa-merge);
  box-shadow: 0 4px 14px rgb(0 0 0 / 45%);
  color: var(--oa-guide-fg);
  font-size: calc(12px + var(--oa-shell-font-delta));
  font-weight: 600;
  white-space: nowrap;
  pointer-events: none;
}

.mergeInsert {
  flex: none;
  align-self: stretch;
  width: 2px;
  margin: 7px 0;
  border-radius: 1px;
  background: var(--oa-merge);
  box-shadow: 0 0 8px var(--oa-merge);
}

.sizeBadge {
  position: absolute;
  right: 10px;
  bottom: 10px;
  z-index: 6;
  height: 22px;
  padding: 0 8px;
  border-radius: 6px;
  background: var(--oa-alias-bg-layer-2);
  box-shadow: 0 0 0 1px var(--oa-border-popup), 0 6px 16px rgba(0, 0, 0, 0.45);
  color: var(--oa-alias-label-primary);
  font-size: var(--oa-shell-font-size);
  line-height: 22px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  pointer-events: none;
}

.tabInsert {
  position: absolute;
  top: 7px;
  bottom: 7px;
  width: 2px;
  margin-left: -1px;
  border-radius: 1px;
  background: var(--oa-merge);
  pointer-events: none;
}

.tab[data-dragged] {
  opacity: 0.45;
}

.detachedTab {
  position: absolute;
  top: 0;
  left: 0;
  will-change: transform;
  display: flex;
  flex-direction: column;
  border-radius: var(--oa-radius-island);
  --oa-alias-bg-base: var(--oa-alias-bg-layer-1);
  background: var(--oa-alias-bg-layer-1);
  box-shadow: var(--oa-card-shadow-drag);
  pointer-events: none;
}

.detachedTab > .head {
  flex: none;
}

.detachedBody {
  flex: 1;
  min-height: 0;
  overflow: hidden;
  border-radius: 0 0 var(--oa-radius-island) var(--oa-radius-island);
}

.mergeChip {
  position: absolute;
  top: 0;
  left: 0;
  z-index: 2147483647;
  will-change: transform;
  pointer-events: none;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 34px 0 10px;
  overflow: hidden;
  border-radius: 6px;
  background: var(--oa-card-head-bg);
  box-shadow: 0 0 0 1px var(--oa-merge), var(--oa-shadow-drag-chip);
  font-size: var(--oa-shell-font-size);
  color: var(--oa-alias-label-primary);
  white-space: nowrap;
}

.mergeChipCount {
  position: absolute;
  top: 10px;
  right: 8px;
  height: 16px;
  padding: 0 5px;
  border-radius: 8px;
  background: var(--oa-merge);
  color: var(--oa-guide-fg);
  font-size: calc(10.5px + var(--oa-shell-font-delta));
  font-weight: 700;
  line-height: calc(16px + var(--oa-shell-font-delta));
}

.boundsEdge {
  position: absolute;
  pointer-events: none;
  box-shadow: 0 0 10px color-mix(in srgb, var(--oa-alias-label-primary) 70%, transparent);
}

.boundsEdge[data-oa-bounds-edge='left'],
.boundsEdge[data-oa-bounds-edge='right'] {
  width: 4px;
  background: linear-gradient(
    to bottom,
    transparent,
    color-mix(in srgb, var(--oa-alias-label-primary) 70%, transparent) 20%,
    color-mix(in srgb, var(--oa-alias-label-primary) 70%, transparent) 80%,
    transparent
  );
}

.boundsEdge[data-oa-bounds-edge='top'],
.boundsEdge[data-oa-bounds-edge='bottom'] {
  height: 4px;
  background: linear-gradient(
    to right,
    transparent,
    color-mix(in srgb, var(--oa-alias-label-primary) 70%, transparent) 20%,
    color-mix(in srgb, var(--oa-alias-label-primary) 70%, transparent) 80%,
    transparent
  );
}

.guides {
  position: absolute;
  inset: 0;
  pointer-events: none;
}

.guide {
  position: absolute;
  display: grid;
  place-items: center;
  background: var(--oa-guide);
}

.guide[data-guide='vertical'] {
  width: 1px;
  box-shadow: var(--oa-guide-glow);
}

.guide[data-guide='horizontal'] {
  height: 1px;
  box-shadow: var(--oa-guide-glow);
}

.guide[data-guide='gap-across'] {
  height: 1px;
}

.guide[data-guide='gap-down'] {
  width: 1px;
}

.guide[data-guide^='gap']::before,
.guide[data-guide^='gap']::after {
  content: '';
  position: absolute;
  background: var(--oa-guide);
}

.guide[data-guide='gap-across']::before,
.guide[data-guide='gap-across']::after {
  top: -3px;
  width: 1px;
  height: 7px;
}

.guide[data-guide='gap-across']::before {
  left: 0;
}

.guide[data-guide='gap-across']::after {
  right: 0;
}

.guide[data-guide='gap-down']::before,
.guide[data-guide='gap-down']::after {
  left: -3px;
  width: 7px;
  height: 1px;
}

.guide[data-guide='gap-down']::before {
  top: 0;
}

.guide[data-guide='gap-down']::after {
  bottom: 0;
}

.guide > b {
  position: relative;
  z-index: 1;
  height: 16px;
  padding: 0 5px;
  border-radius: 4px;
  background: var(--oa-guide);
  box-shadow: var(--oa-guide-glow);
  color: var(--oa-guide-fg);
  font-size: calc(10px + var(--oa-shell-font-delta));
  font-weight: 700;
  line-height: calc(16px + var(--oa-shell-font-delta));
}

.headActions {
  position: absolute;
  right: var(--v-head-inset);
  top: 0;
  height: 100%;
  z-index: 2;
  display: flex;
  align-items: center;
  gap: var(--v-head-gap);
  padding-left: var(--v-head-fade);
  pointer-events: none;
}

.headActions::before {
  content: '';
  position: absolute;
  inset: 0;
  z-index: -1;
  background: linear-gradient(to right, transparent, var(--v-head-strip) var(--v-head-fade));
  transition: opacity var(--v-head-reveal) var(--v-ease);
}

.headActions > .headButton {
  pointer-events: auto;
  transition: opacity var(--v-head-reveal) var(--v-ease), display var(--v-head-reveal) allow-discrete;
}

@media (hover: hover) {
  @starting-style {
    .headActions > .headButton:not([data-oa-card-close]):not([aria-pressed='true']):not([data-linked]) { opacity: 0; }
  }

  .card:not([data-maximized]):not([data-focused]):not(:hover):not(:focus-within)
  .head:not([data-menu-open]) .headActions::before {
    opacity: 0;
  }

  .card:not([data-maximized]):not([data-focused]):not(:hover):not(:focus-within)
  .head:not([data-menu-open]) .headActions
  .headButton:not([data-oa-card-close]):not([aria-pressed='true']):not([data-linked]) {
    display: none;
    opacity: 0;
    pointer-events: none;
  }
}

.head > [data-oa-add-tab] {
  margin-left: var(--v-head-add-gap);
}

.head .tabsMore { min-width: 34px; justify-content: center; }

.head > .grow {
  margin-right: var(--actions-width);
  min-width: var(--v-head-blank);
}

.tabs[data-fit-icons] .tab[data-icon-only] {
  flex-shrink: 1;
  min-width: var(--v-head-button);
}

@container card-controls (width < 348px) {
  .head > .grow {
    margin-right: 0;
    min-width: var(--actions-width);
    align-self: flex-start;
    margin-top: 4px;
    height: 2px;
  }
  .tabs[data-float] { --floating: 1; }
  .head > .tabs[data-float] + [data-oa-add-tab] {
    z-index: 2;
    transition: translate 0s var(--v-head-reveal), background-color 0s var(--v-head-reveal);
  }

  .tabs[data-float] ~ .headActions::before { transition: opacity 0s var(--v-head-reveal); }
  @media (hover: hover) {
    .card:is(:hover, :focus-within, [data-focused]) .tabs[data-float] ~ .headActions::before,
    .head[data-menu-open] .tabs[data-float] ~ .headActions::before { transition: none; }
  }
  .tabs[data-float] .tab[aria-selected='true'] {
    max-width: min(60cqi, calc(100cqi - var(--actions-width) - var(--v-head-button) - var(--v-head-add-gap)));
    padding: 0 10px 0 11px;
    gap: 7px;
    flex-shrink: 0;
  }
  .tabs[data-float] .tab[aria-selected='false'] {
    flex: 0 1 auto;
    width: auto;
    min-width: var(--icon-tab-width);
    overflow: hidden;
    padding: 0 10px 0 11px;
    justify-content: flex-start;
  }

  .tabs[data-float] .tab[aria-selected='false'] > .icon {
    position: relative;
    left: calc(50% - (var(--tab-glyph-size) + 1px) / 2);
  }
  .tabs[data-float] .tab[aria-selected='false'] > .title {
    position: static;
    width: auto;
    height: auto;
    clip-path: none;
    opacity: 0;
  }
  .tabs[data-float] .tab[aria-selected='false'] > .tabClose { display: block; visibility: hidden; }
  @media (hover: hover) {
    .card:is(:hover, :focus-within, [data-focused]) .tabs[data-float] + [data-oa-add-tab],
    .head[data-menu-open] .tabs[data-float] + [data-oa-add-tab] {
      transition: none;
      translate: var(--add-offset) 0;
      background: var(--v-head-strip);
    }
  }

  .head[data-title-line] > [data-oa-add-tab] {
    z-index: 3;
  }
  .head[data-title-line] > .grow,
  .head > .tabs[data-float] ~ .grow {
    min-width: calc(var(--v-head-blank) + var(--kept-actions) * (var(--v-head-button) + var(--v-head-gap)));
  }
  .head[data-title-line] > .grow {
    transition: min-width 0s var(--v-head-reveal);
  }
  .card:is([data-focused], :focus-within) .head[data-title-line] > .grow,
  .head[data-title-line][data-menu-open] > .grow {
    transition: none;
    min-width: var(--actions-width);
  }
  @media (hover: hover) {
    .card:hover .head[data-title-line] > .grow { transition: none; min-width: var(--actions-width); }
  }
}

@media (prefers-reduced-motion: reduce) {
  .head > .tabs[data-float] + [data-oa-add-tab],
  .head[data-title-line] > .grow,
  .tabs[data-float] ~ .headActions::before,
  .headActions::before,
  .headActions > .headButton { transition: none; }
}

.headButton {
  position: relative;
  width: var(--v-head-button);
  height: var(--v-head-button);
  display: grid;
  place-items: center;
  flex: none;
  border: 0;
  border-radius: 6px;
  background: none;
  color: var(--v-head-muted);
  padding: 0;
  cursor: pointer;
}

@media (hover: hover) {
  .headButton:not([aria-pressed='true']):hover {
    color: var(--v-icon);
    background: var(--oa-alias-interactive-bg-hover);
  }
}

.headButton:active,
.headButton[aria-expanded='true'] {
  background: var(--oa-alias-interactive-bg-active);
}

.headButton:focus-visible {
  outline: none;
  box-shadow: 0 0 0 1px var(--oa-focus-ring), 0 0 0 4px color-mix(in srgb, var(--oa-focus-ring) 30%, transparent);
}

.body {
  position: relative;
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;

  clip-path: inset(calc(-1 * var(--oa-radius-island)) 0 0 round var(--oa-radius-island));
}

@keyframes fadeTop {
  to { --oa-fade-top: 18px; }
}

@keyframes fadeBottom {
  from { --oa-fade-bottom: 18px; }
}

.content [data-conversation-scroll] {
  overscroll-behavior-y: contain;
  mask-image: linear-gradient(transparent, black var(--oa-fade-top), black calc(100% - var(--oa-fade-bottom)), transparent);
  animation-name: fadeTop, fadeBottom;
  animation-timing-function: linear;
  animation-fill-mode: both;
  animation-timeline: scroll(self y), scroll(self y);
  animation-range: 0px 18px, calc(100% - 18px) 100%;
}

.content {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.banner {
  flex: none;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px 12px;
  color: var(--oa-alias-label-secondary);
  background: var(--oa-alias-card-tile-fill);
}

.message {
  flex: 1;
  display: grid;
  place-items: center;
  padding: 16px;
  color: var(--oa-alias-label-secondary);
  text-align: center;
}

.button {
  height: 26px;
  padding: 0 10px;
  border: 0;
  border-radius: 6px;
  background: var(--oa-alias-interactive-bg-hover);
  color: var(--oa-alias-label-primary);
  font: inherit;
}

.gridArea {
  flex: 1;
  min-height: 0;
  container: oa-grid / size;
}

.grid {

  --oa-grid-pad-top: 14px;
  --oa-grid-pad-x: 16px;
  --oa-grid-pad-bottom: 12px;
  --oa-grid-mid-top: 8px;
  --oa-grid-mid-bottom: 2px;
  height: 100%;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: safe center;
  padding: calc(var(--oa-grid-pad-top) + var(--oa-grid-mid-top)) var(--oa-grid-pad-x)
    calc(var(--oa-grid-pad-bottom) + var(--oa-grid-mid-bottom));
  overflow: hidden auto;
  scrollbar-width: none;
}

.grid[data-more] {
  mask-image: linear-gradient(#000 calc(100% - 28px), transparent);
}

.gridTiles {
  width: 100%;

  max-width: min(640px, calc(var(--oa-grid-count) * 110px - 6px));
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(92px, 1fr));
  justify-items: center;
  gap: 2px 6px;
}

.gridTile {
  width: 100%;
  max-width: 104px;
  height: 86px;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 6px 4px;
  border: 0;
  border-radius: 10px;
  background: none;
  color: var(--oa-alias-label-secondary);
  font: inherit;
  outline: none;

  user-select: none;
}

.gridGlyph {
  width: 44px;
  height: 44px;
  border-radius: 12px;
  transition: transform 160ms ease, filter 160ms ease;
}

.gridName {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: calc(12px + var(--oa-shell-font-delta));
}

@media (hover: hover) {
  .gridTile:hover {
    background: var(--oa-alias-interactive-bg-hover);
    color: var(--oa-alias-label-primary);
  }

  .gridTile:hover .gridGlyph {
    transform: translateY(-2px) scale(1.03);
  }
}

.gridTile:active {
  background: var(--oa-alias-interactive-bg-active);
}

.gridTile:active .gridGlyph {
  transform: scale(.96);
  filter: brightness(.9);
}

.gridTiles[data-keyboard] .gridTile:focus .gridGlyph {
  outline: 2px solid var(--oa-focus-ring);
  outline-offset: 3px;
}

@container oa-grid (width < 360px) {
  .gridTiles { grid-template-columns: repeat(var(--oa-grid-compact-columns), 1fr); }
}

@container oa-grid (width < 360px) or (height < 224px) {
  .grid { --oa-grid-pad-top: 10px; --oa-grid-pad-x: 12px; --oa-grid-pad-bottom: 8px; --oa-grid-mid-top: 6px; }
  .gridTiles { gap: 2px 4px; }
  .gridTile { height: 66px; gap: 6px; padding: 4px 2px; }
  .gridGlyph { width: 34px; height: 34px; border-radius: 10px; }
  .gridGlyph svg { width: 18px; height: 18px; }
  .gridName { font-size: calc(11px + var(--oa-shell-font-delta)); }
}

.resize {
  position: absolute;
  z-index: 1;
  touch-action: none;
}

.resize[data-edge='n'], .resize[data-edge='s'] { left: 14px; right: 14px; cursor: ns-resize; }
.resize[data-edge='e'], .resize[data-edge='w'] { top: 14px; bottom: 14px; width: 5px; cursor: ew-resize; }
.resize[data-edge='n'] { top: 0; height: 4px; }
.resize[data-edge='s'] { bottom: 0; height: 5px; }
.resize[data-edge='e'] { right: 0; }
.resize[data-edge='w'] { left: 0; }
.resize[data-edge='se'], .resize[data-edge='sw'] { width: 14px; height: 14px; }
.resize[data-edge='ne'], .resize[data-edge='nw'] { width: 12px; height: 12px; }
.resize[data-edge='ne'] { top: 0; right: 0; cursor: nesw-resize; }
.resize[data-edge='sw'] { bottom: 0; left: 0; cursor: nesw-resize; }
.resize[data-edge='nw'] { top: 0; left: 0; cursor: nwse-resize; }
.resize[data-edge='se'] { bottom: 0; right: 0; cursor: nwse-resize; }

.resize[data-edge='se']::after {
  content: '';
  position: absolute;
  right: 4px;
  bottom: 4px;
  width: 7px;
  height: 7px;
  border-right: 1.5px solid var(--oa-alias-label-caption);
  border-bottom: 1.5px solid var(--oa-alias-label-caption);
  border-bottom-right-radius: 3px;
  opacity: 0;
  transition: opacity 80ms cubic-bezier(.2, 0, 0, 1);
}

@media (hover: hover) {
  .card:hover .resize[data-edge='se']::after {
    opacity: 1;
  }
}

.zoomChip {
  position: absolute;
  right: calc(12px + var(--oa-bar-right, 0px));
  bottom: calc(12px + var(--oa-bar-bottom, 0px));
  height: 32px;
  display: flex;
  align-items: center;
  padding: 0 4px;
  border-radius: 8px;
  background: var(--oa-alias-bg-layer-1);
  box-shadow: 0 0 0 1px var(--oa-card-ring), var(--oa-card-shadow);
  z-index: 2;
}

.zoomButton {
  height: 24px;
  min-width: 48px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 0 4px 0 6px;
  border: 0;
  border-radius: 6px;
  background: none;
  color: var(--oa-alias-label-secondary);
  font: inherit;
  font-size: var(--oa-shell-font-size);
  font-variant-numeric: tabular-nums;
}

@media (hover: hover) {
  .zoomButton:hover {
    background: var(--oa-alias-interactive-bg-hover);
    color: var(--oa-alias-label-primary);
  }
}

.card[data-oa-status='error'],
.card[data-oa-status='failed'] { --oa-st: var(--oa-alias-state-error-primary); }
.card[data-oa-status='approval'] { --oa-st: var(--oa-attention); }
.card[data-oa-status='replied'] { --oa-st: var(--oa-unread); }
.card[data-oa-status='running'] {
  --oa-st: var(--oa-status-running);
  --oa-card-ring-focused: transparent;
  --oa-card-ring-status: transparent;
}
.card[data-oa-status='creating'] { --oa-st: var(--oa-status-running); }

.card[data-oa-status-light]:where(:not(
  [data-focused], [data-maximized], [data-oa-status-light='quiet'], [data-oa-face='summary'], [data-oa-face='block'],
  [data-merge-target], [data-file-drop-target]
)) {
  box-shadow: 0 0 0 1px var(--oa-card-ring-status), var(--oa-card-shadow);
}

.card[data-oa-status-light]:where(:not([data-oa-status-light='quiet']))::after {
  box-shadow: none;
}

.card[data-oa-link-mark='panel-target'] {
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--link-color) 70%, #000), var(--oa-card-shadow);
}

.card[data-oa-link-mark='pick-target'] {
  box-shadow: 0 0 0 1.5px var(--link-color), var(--oa-card-shadow);
}

.card:is([data-oa-link-mark='pointed'], [data-oa-link-mark='drop-target']) {
  box-shadow:
    0 0 0 1px color-mix(in srgb, var(--link-color) 80%, #000),
    0 0 0 4px color-mix(in srgb, var(--link-color) 16%, transparent),
    var(--oa-card-shadow);
}

.card .tab[data-oa-link-pointed][aria-selected],
.card .titleTab[data-oa-link-pointed] {
  box-shadow: inset 0 0 0 1.5px var(--link-color);
}

.card[data-oa-link-mark='pick-dim'] {
  filter: brightness(.82);
}

.card[data-oa-status-light='quiet'] .titleTab .title,
.card[data-oa-status='creating'] .titleTab .title {
  color: var(--oa-alias-label-secondary);
}

@keyframes statusFlow {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}

.statusFlow {
  --oa-flow-color: var(--oa-st);
  --oa-flow-round: 8s;
  --oa-flow-width: 1.5px;
  --oa-flow-corner: var(--oa-radius-island);
  --oa-flow-tail: color-mix(in srgb, oklch(from var(--oa-flow-color) calc(l - .16) calc(c * .8) calc(h - 16)) 60%, transparent);
  --oa-flow-middle: oklch(from var(--oa-flow-color) calc(l - .08) calc(c * .85) calc(h - 8));
  --oa-flow-body: oklch(from var(--oa-flow-color) l calc(c * .85) h);
  --oa-flow-head: oklch(from var(--oa-flow-color) min(l + .08, .73) calc(c * .75) calc(h + 14));

  position: absolute;
  inset: 0;
  z-index: 4;
  pointer-events: none;
  container-type: size;

  transition: --oa-flow-head 1ms, opacity 0s cubic-bezier(0.2, 0, 0, 1);
}

.statusFlow[data-oa-status-flow='focused'] { --oa-flow-color: var(--oa-canvas-tone); }
.statusFlow[data-oa-status-flow='running'] { --oa-flow-round: 4.8s; }

.flowPart {
  --at-x: 0px;
  --at-y: 0px;

  position: absolute;
  box-sizing: border-box;
  overflow: hidden;
  mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
  mask-composite: exclude;
}

.flowPart:is([data-part='top'], [data-part='bottom']) {
  left: 0;
  right: 0;
  height: var(--oa-flow-corner);
  padding: 0 var(--oa-flow-width);
}

.flowPart[data-part='top'] {
  top: 0;
  padding-top: var(--oa-flow-width);
  border-radius: var(--oa-flow-corner) var(--oa-flow-corner) 0 0;
}

.flowPart[data-part='bottom'] {
  --at-y: calc(100cqh - var(--oa-flow-corner));

  bottom: 0;
  padding-bottom: var(--oa-flow-width);
  border-radius: 0 0 var(--oa-flow-corner) var(--oa-flow-corner);
}

.flowPart:is([data-part='left'], [data-part='right']) {
  --at-y: var(--oa-flow-corner);

  top: var(--oa-flow-corner);
  bottom: var(--oa-flow-corner);
  width: var(--oa-flow-corner);
}

.flowPart[data-part='left'] {
  left: 0;
  padding-left: var(--oa-flow-width);
}

.flowPart[data-part='right'] {
  --at-x: calc(100cqw - var(--oa-flow-corner));

  right: 0;
  padding-right: var(--oa-flow-width);
}

.flowLight {
  --light-size: 256px;

  position: absolute;
  top: calc(50cqh - var(--at-y) - var(--light-size) / 2);
  left: calc(50cqw - var(--at-x) - var(--light-size) / 2);
  width: var(--light-size);
  height: var(--light-size);
  max-width: none;
  scale: calc((100cqw + 100cqh) / var(--light-size));
}

.statusFlow:not([data-oa-status-flow='still']) .flowLight {
  will-change: transform;
  animation: statusFlow var(--oa-flow-round) linear infinite;
  animation-delay: calc(var(--oa-flow-start, 0) * -1 * var(--oa-flow-round));
}

.statusFlow[data-oa-flow-paused] .flowLight {
  animation-play-state: paused;
}

.card:is([data-merge-target], [data-file-drop-target]) > .statusFlow {
  visibility: hidden;
}

@keyframes statusRing {
  to { transform: rotate(360deg); }
}

.statusRing {
  flex: none;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  corner-shape: round;
  background: conic-gradient(from 0deg, transparent 0 18%, var(--oa-st) 100%);
  mask: radial-gradient(circle, transparent 2.6px, #000 3.2px);
  animation: statusRing 1s linear infinite;
}

.statusDot {
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  corner-shape: round;
  background: var(--oa-st);
  box-shadow: 0 0 6px color-mix(in srgb, var(--oa-st) 80%, transparent);
}

.statusChip {
  flex: none;
  height: 18px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  margin-left: 2px;
  padding: 0 7px 0 6px;
  border-radius: 9px;
  font-size: calc(11px + var(--oa-shell-font-delta));
  font-weight: 500;
  line-height: calc(18px + var(--oa-shell-font-delta));
  white-space: nowrap;
  color: color-mix(in srgb, var(--oa-st) 78%, var(--oa-alias-label-on-color));
  background: color-mix(in srgb, var(--oa-st) 15%, transparent);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--oa-st) 30%, transparent);
}

.statusChip[data-light='quiet'] {
  padding: 0 7px;
  color: var(--oa-alias-label-secondary);
  background: var(--oa-status-quiet-bg);
  box-shadow: inset 0 0 0 1px var(--oa-badge-bg-hover);
}

.statusTime {
  font-family: var(--oa-font-mono, ui-monospace, monospace);
  font-size: calc(10.5px + var(--oa-shell-font-delta));
  font-weight: 500;
  opacity: .72;
}

@container card-head (width < calc(27.6923em - 12px)) {
  .statusChip .statusTime { display: none; }
}

.tabs .statusTime { display: none; }

.tabs[data-compact] .statusChip {
  width: 16px;
  margin-left: 0;
  padding: 0;
  justify-content: center;
}

.tabs[data-compact] .statusWord { display: none; }

@container card-head (width < calc(25.3846em - 12px)) {
  .statusChip,
  .statusChip[data-light='quiet'] {
    box-sizing: border-box;
    width: 18px;
    padding: 0;
    justify-content: center;
  }

  .statusChip .statusWord { display: none; }
  .statusChip[data-light='quiet']::before {
    content: '';
    width: 6px;
    height: 6px;
    border-radius: 50%;
    corner-shape: round;
    background: var(--oa-alias-label-tertiary);
  }
}

.tabMark {
  flex: none;
  width: 14px;
  height: 14px;
  margin-left: auto;
  display: grid;
  place-items: center;
}

.tabMark[data-light='glow'] .statusDot,
.tabMark[data-light='lit'] .statusDot {
  width: 7px;
  height: 7px;
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--oa-st) 22%, transparent);
}

.tabMark[data-oa-tab-mark='error'] { --oa-st: var(--oa-alias-state-error-primary); }
.tabMark[data-oa-tab-mark='failed'] { --oa-st: var(--oa-alias-state-error-primary); }
.tabMark:is([data-oa-tab-mark='approval'], [data-oa-tab-mark='calling']) { --oa-st: var(--oa-attention); }
.tabMark[data-oa-tab-mark='replied'] { --oa-st: var(--oa-unread); }
.tabMark[data-oa-tab-mark='running'],
.tabMark[data-oa-tab-mark='creating'] { --oa-st: var(--oa-status-running); }

.tabMark[data-oa-tab-mark='running'] {
  width: 10px;
  height: 10px;
}

.tabMark + .tabClose {
  display: none;
}

@media (hover: hover) {
  .tab:hover > .tabMark { display: none; }
  .tab:hover > .tabMark[data-oa-tab-mark='running'] + .tabClose {
    margin-inline: -2px;
  }
  .tab:hover > .tabMark + .tabClose { display: grid; }
}

.icon:has(> .tabMark) {
  position: relative;
}

.tabMark[data-oa-at-icon] {
  position: absolute;
  top: -3px;
  right: -4px;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  corner-shape: round;
  background: var(--oa-st);
  box-shadow: 0 0 0 1.5px var(--oa-notice-tail);
}

.tabMark[data-oa-at-icon] > .statusRing,
.tabMark[data-oa-at-icon] > .statusDot {
  display: none;
}

.tabsMore:has(> .hiddenTabsMark) {
  position: relative;
}

.hiddenTabsMark {
  position: absolute;
  top: 0;
  right: -1px;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  corner-shape: round;
  background: var(--oa-st);
  box-shadow: 0 0 0 1.5px var(--oa-notice-tail);
}

.hiddenTabsMark[data-oa-hidden-mark='error'],
.hiddenTabsMark[data-oa-hidden-mark='failed'] { --oa-st: var(--oa-alias-state-error-primary); }
.hiddenTabsMark[data-oa-hidden-mark='approval'] { --oa-st: var(--oa-attention); }
.hiddenTabsMark[data-oa-hidden-mark='replied'] { --oa-st: var(--oa-unread); }
.hiddenTabsMark[data-oa-hidden-mark='running'],
.hiddenTabsMark[data-oa-hidden-mark='creating'] { --oa-st: var(--oa-status-running); }

.content[data-stale] {
  opacity: .4;
  filter: saturate(.3);
}

.statusStrip {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 2;
  height: 38px;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 10px 0 14px;
  font-size: calc(12px + var(--oa-shell-font-delta));
  color: var(--oa-alias-label-secondary);
  background: var(--oa-status-strip-bg);
  border-top: 1px solid var(--oa-border);
}

.archivedStrip {
  right: 16px;
  bottom: 12px;
  left: 16px;
  height: 48px;
  max-width: 768px;
  margin: 0 auto;
  padding: 0 8px 0 14px;
  border: 1px solid var(--oa-border);
  border-radius: 18px;
  corner-shape: superellipse(1.5);
  background: var(--oa-specific-input-major);
  font-size: calc(13px + var(--oa-shell-font-delta));
}

.statusStrip > svg {
  flex: none;
  filter: grayscale(1);
  opacity: .8;
}

.statusStripText {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.statusStripAction {
  flex: none;
  padding: 2px 4px;
  border: 0;
  border-radius: 4px;
  background: none;
  color: var(--oa-action-text);
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}

.cannotOpen {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 3px;
  padding: 0 22px 6px;
  text-align: center;
}

.cannotOpenPlate {
  position: relative;
  width: 44px;
  height: 44px;
  margin-bottom: 10px;
  border-radius: 12px;
  display: grid;
  place-items: center;
  color: var(--oa-alias-label-tertiary);
  background: var(--oa-card-head-bg);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, .14), inset 0 0 0 1px rgba(255, 255, 255, .06), 0 1px 0 #111214, 0 8px 16px -6px rgba(0, 0, 0, .7);
}

.cannotOpenPlate > svg {
  filter: grayscale(1) brightness(.85);
}

.cannotOpenBadge {
  position: absolute;
  right: -6px;
  bottom: -6px;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  corner-shape: round;
  display: grid;
  place-items: center;
  color: var(--oa-alias-label-secondary);
  background: var(--oa-status-quiet-bg);
  box-shadow: 0 0 0 2px var(--oa-alias-bg-layer-1);
}

.cannotOpenBadge > svg {
  filter: grayscale(1) brightness(1.1);
}

.cannotOpenBadge[data-danger] {
  color: var(--oa-alias-state-error-primary);
  background: color-mix(in srgb, var(--oa-alias-state-error-primary) 24%, var(--oa-status-quiet-bg));
}

.cannotOpenBadge[data-danger] > svg {
  filter: none;
}

.cannotOpenTitle {
  font-size: calc(13px + var(--oa-shell-font-delta));
  font-weight: 600;
  color: var(--oa-alias-label-primary);
}

.cannotOpenReason {
  font-size: calc(12px + var(--oa-shell-font-delta));
  line-height: 1.5;
  color: var(--oa-alias-label-tertiary);
}

.cannotOpenActions {
  margin-top: 10px;
  display: flex;
  align-items: center;
  gap: 6px;
}

.cannotOpenButton,
.cannotOpenPrimary {
  height: 24px;
  padding: 0 10px;
  border: 0;
  border-radius: 6px;
  background: none;
  color: var(--oa-alias-label-secondary);
  font: inherit;
  font-size: calc(12px + var(--oa-shell-font-delta));
  white-space: nowrap;
  cursor: pointer;
}

.cannotOpenPrimary {
  color: var(--oa-fg-on-selected);
  font-weight: 600;
  background: var(--oa-tab-selected-fill);
  box-shadow: inset 0 0 0 1px var(--oa-tab-selected-stroke);
}

@keyframes skeletonBreathe {
  to { opacity: .45; }
}

@keyframes skeletonSweep {
  from { background-position: 100% 0; }
  to { background-position: -120% 0; }
}

.skeleton {
  position: absolute;
  inset: 0;
  z-index: 1;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px 14px;
  background: var(--oa-alias-bg-layer-1);
  pointer-events: none;
}

.body > .skeleton:only-child {
  position: static;
  flex: 1;
}

.skeleton > i {
  display: block;
  height: 10px;
  border-radius: 5px;
  background: color-mix(in srgb, var(--oa-alias-label-primary) 8%, transparent);
}

.skeleton > .skeletonTall {
  height: 44px;
  border-radius: 8px;
}

.skeleton[data-oa-skeleton='loading'] > i {
  animation: skeletonBreathe 1.6s ease-in-out infinite alternate;
}

.skeleton[data-oa-skeleton='creating'] > i {
  background: linear-gradient(
    90deg,
    color-mix(in srgb, var(--oa-alias-label-primary) 8%, transparent) 0%,
    color-mix(in srgb, var(--oa-status-running) 18%, transparent) 45%,
    color-mix(in srgb, var(--oa-alias-label-primary) 8%, transparent) 70%
  ) 0 0 / 220% 100%;
  animation: skeletonSweep 1.6s linear infinite;
}

@media (prefers-reduced-motion: reduce) {
  .statusFlow:not([data-oa-status-flow='still']) .flowLight,
  .statusRing,
  .skeleton > i {
    animation: none;
  }
}
.summary-face,
.summary-block {
  position: absolute;
  inset: 0 auto auto 0;
  z-index: 4;
  box-sizing: border-box;
  width: calc(100% * var(--oa-face-zoom, 1));
  height: calc(100% * var(--oa-face-zoom, 1));
  transform: scale(calc(1 / var(--oa-face-zoom, 1)));
  transform-origin: 0 0;
  cursor: default;
  user-select: none;
  --oa-face-kind-or-neutral: var(--oa-face-kind, var(--oa-alias-label-caption));
}
.summary-face {
  overflow: hidden;
  isolation: isolate;
  padding: 12px 10px 8px;
  border-radius: 6px;
  background: var(--oa-alias-bg-layer-1);
  box-shadow: 0 0 0 1px var(--oa-card-ring), var(--oa-card-shadow);
}

.summary-face::before {
  content: '';
  position: absolute;
  inset: 0 0 auto;
  height: 4px;
  background: var(--oa-face-kind-or-neutral);
}
.summary-face::after {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: inherit;
  box-shadow: var(--oa-card-rim);
  pointer-events: none;
}
.summary-face[data-focused] {
  box-shadow: 0 0 0 1px var(--oa-canvas-edge), var(--oa-card-shadow-focus);
}
.summary-face[data-focused]::after {
  box-shadow: var(--oa-card-rim-focus);
}
.summary-title {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: calc(13px + var(--oa-shell-font-delta));
  font-weight: 700;
  color: var(--oa-alias-label-primary);
  white-space: nowrap;
}
.summary-icon {
  position: relative;
  display: inline-flex;
  flex: none;
}
.summary-name {
  overflow: hidden;
  text-overflow: ellipsis;
}
.summary-line {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 3px;
  overflow: hidden;
  font-size: calc(11px + var(--oa-shell-font-delta));
  color: var(--oa-alias-label-secondary);
  white-space: nowrap;
  text-overflow: ellipsis;
}
.summary-block {
  border-radius: 3px;
  background: color-mix(in srgb, var(--oa-face-kind-or-neutral) 30%, var(--oa-alias-bg-layer-1));
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--oa-face-kind-or-neutral) 55%, transparent);
}
.summary-block[data-focused] {
  box-shadow: 0 0 0 1.5px var(--oa-canvas-edge);
}

.summary-corner {
  position: absolute;
  top: 4px;
  right: 4px;
}
.summary-block > .summary-corner > * {
  width: auto;
  height: auto;
}
}
`
