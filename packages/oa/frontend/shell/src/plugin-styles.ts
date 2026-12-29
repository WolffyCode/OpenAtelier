/** Scoped V2 gallery, plugin tiles, settings controls and marketplace surfaces. */
export const pluginStyles = `
.oa-gallery-bar {
  position: sticky;
  top: -2px;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: -2px;
  padding: 2px 0 14px;
  background: var(--oa-alias-bg-layer-1);
  font-size: calc(14px + var(--oa-shell-font-delta));
}
.oa-gallery-tabs {
  display: inline-flex;
  gap: 2px;
  padding: 2px;
  border: 1px solid var(--oa-border);
  border-radius: 8px;
  background: var(--oa-bg-field);
}
.oa-gallery-bar > .oa-gallery-tabs {
  margin-inline-end: auto;
}
.oa-gallery-tabs button {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 12px;
  border-radius: 6px;
  color: var(--oa-alias-label-secondary);
  white-space: nowrap;
}
.oa-gallery-tabs button[aria-selected="true"] {
  background: var(--oa-alias-bg-overlay);
  color: var(--oa-alias-label-primary);
  font-weight: 500;
}
.oa-gallery-tabs[data-small] button {
  height: 26px;
  padding: 0 11px;
  font-size: calc(13px + var(--oa-shell-font-delta));
}
.oa-gallery-tabs small,
.oa-gallery-chips small {
  color: var(--oa-alias-label-tertiary);
  font-weight: 400;
  font-size: inherit;
}
.oa-gallery-checked {
  color: var(--oa-alias-label-tertiary);
  font-size: calc(12px + var(--oa-shell-font-delta));
  white-space: nowrap;
}
.oa-gallery-bar .oa-gallery-refresh {
  display: grid;
  flex: none;
  place-items: center;
  width: 28px;
  height: 28px;
  border-radius: 6px;
  color: var(--oa-alias-label-secondary);
}
.oa-gallery-refresh[data-turning] svg,
.oa-gallery-spinner {
  animation: oa-gallery-turn .9s linear infinite;
}
.oa-gallery-add.oa-gallery-add {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  box-sizing: border-box;
  height: 32px;
  padding: 0 10px;
  border: 1px solid var(--oa-border-field);
  border-radius: 8px;
  white-space: nowrap;
}
.oa-gallery-finder {
  display: flex;
  gap: 8px;
  margin-bottom: 12px;
}
.oa-gallery-finder label {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 10px;
  box-sizing: border-box;
  height: 32px;
  padding: 0 12px;
  border: 1px solid var(--oa-border-field);
  border-radius: 8px;
  background: var(--oa-bg-field);
  color: var(--oa-alias-label-tertiary);
  font-size: calc(14px + var(--oa-shell-font-delta));
}
.oa-gallery-finder label:focus-within {
  border-color: var(--oa-focus-ring);
}
.oa-gallery-finder input {
  flex: 1;
  min-width: 0;
  padding: 0;
  border: 0;
  outline: none;
  background: none;
  color: var(--oa-alias-label-primary);
  font: inherit;
}
.oa-gallery-finder input::placeholder {
  color: var(--oa-alias-label-tertiary);
}
.oa-gallery-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 14px;
}
.oa-gallery-chips.oa-gallery-chips button {
  display: flex;
  align-items: center;
  gap: 6px;
  box-sizing: border-box;
  height: 28px;
  padding: 0 12px;
  border: 1px solid var(--oa-border);
  border-radius: 14px;
  color: var(--oa-alias-label-secondary);
}
.oa-gallery-chips.oa-gallery-chips button:disabled {
  opacity: .4;
}
.oa-gallery-chips.oa-gallery-chips button[aria-checked="true"] {
  border-color: var(--oa-focus-ring);
  background: var(--oa-accent-soft);
  color: var(--oa-alias-label-primary);
}
.oa-gallery-tile {
  display: grid;
  min-width: 0;
}
.oa-gallery-nothing {
  display: grid;
  justify-items: center;
  gap: 6px;
  padding: 88px 0;
  color: var(--oa-alias-label-tertiary);
  font-size: calc(14px + var(--oa-shell-font-delta));
  text-align: center;
}
.oa-gallery-nothing[data-small] {
  padding: 28px 0 20px;
}
.oa-gallery-nothing b {
  margin-top: 6px;
  color: var(--oa-alias-label-primary);
  font-weight: 500;
}
.oa-gallery-nothing button {
  margin-top: 8px;
}
.oa-gallery-layer {
  position: absolute;
  inset: 0;
  z-index: 2;
  display: grid;
  grid-template: minmax(0, 1fr) / minmax(0, 1fr);
  place-items: center;
}
.oa-gallery-shade {
  position: absolute;
  inset: 0;
  background: var(--oa-bg-question-scrim);
}
.oa-gallery-layer .oa-gallery-close {
  position: absolute;
  inset-block-start: 14px;
  inset-inline-end: 16px;
  z-index: 1;
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  border-radius: 50%;
  corner-shape: round;
  background: var(--oa-bg-recess);
  color: var(--oa-alias-label-secondary);
}
@keyframes oa-gallery-turn {
  to { transform: rotate(360deg); }
}
@media (hover: hover) {
  .oa-gallery-tabs button:hover {
    color: var(--oa-alias-label-primary);
  }
  .oa-gallery-bar .oa-gallery-refresh:hover {
    background: var(--oa-alias-bg-overlay);
    color: var(--oa-alias-label-primary);
  }
  .oa-gallery-add.oa-gallery-add:hover,
  .oa-gallery-chips.oa-gallery-chips button:hover:not([aria-checked="true"], :disabled) {
    border-color: var(--oa-border-strong);
    color: var(--oa-alias-label-primary);
  }
  .oa-gallery-layer .oa-gallery-close:hover {
    background: var(--oa-border);
    color: var(--oa-alias-label-primary);
  }
}
@media (prefers-reduced-motion: reduce) {
  .oa-gallery-refresh[data-turning] svg {
    animation: none;
  }
}
.oa-section-heading {
  display: flex;
  flex: none;
  align-items: center;
  gap: 9px;
  min-height: 32px;
  margin: 16px 0 12px;
}
.oa-section-heading h3 {
  flex: 0 1 auto;
  min-width: 0;
  margin: 0;
  overflow: hidden;
  font-weight: 600;
  font-size: calc(16px + var(--oa-shell-font-delta));
  line-height: calc(24px + var(--oa-shell-font-delta));
  text-overflow: ellipsis;
  white-space: nowrap;
}
.oa-section-heading small {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  color: var(--oa-alias-label-secondary);
  font-size: calc(14px + var(--oa-shell-font-delta));
  line-height: calc(22px + var(--oa-shell-font-delta));
  text-overflow: ellipsis;
  white-space: nowrap;
}
.oa-section-words[data-stacked] small {
  white-space: normal;
}
.oa-section-heading[data-level="list"] h3 {
  font-size: calc(13px + var(--oa-shell-font-delta));
}
.oa-section-heading[data-level="list"] small {
  font-size: calc(12px + var(--oa-shell-font-delta));
}
.oa-pluginIcon-tile {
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
.oa-pluginIcon-glyph {
  transform: scale(var(--oa-plugin-glyph-scale));
}
.oa-parts-switch {
  position: relative;
  flex: none;
  width: 32px;
  height: 18px;
  border-radius: 9px;
  background: var(--oa-border-strong);
  transition: background .16s;
}
.oa-parts-switch::after {
  content: "";
  position: absolute;
  inset-block-start: 1px;
  inset-inline-start: 1px;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  corner-shape: round;
  background: color-mix(in srgb, var(--oa-alias-label-primary) 55%, var(--oa-fg-on-accent));
  transition: transform .16s;
}
.oa-parts-switch[aria-checked="true"] {
  background: var(--oa-accent-fill);
}
.oa-parts-switch[aria-checked="true"]::after {
  transform: translateX(14px);
}
.oa-parts-switch:focus-visible {
  outline-offset: 2px;
}
.oa-parts-button {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  gap: 4px;
  box-sizing: border-box;
  height: 32px;
  padding: 0 10px;
  border: 1px solid var(--oa-border-field);
  border-radius: 8px;
  font-size: calc(14px + var(--oa-shell-font-delta));
  white-space: nowrap;
}
.oa-parts-control .oa-parts-button {
  min-width: 96px;
}
.oa-parts-button[aria-pressed="true"] {
  border-color: var(--oa-focus-ring);
  color: var(--oa-specific-request-label);
}
.oa-parts-button[data-primary] {
  border-color: var(--oa-accent-fill);
  background: var(--oa-accent-fill);
  color: var(--oa-fg-on-accent);
}
.oa-parts-button[data-soft] {
  border-color: transparent;
  background: var(--oa-accent-soft);
  color: var(--oa-specific-request-label);
}
.oa-parts-button[data-danger] {
  border-color: var(--oa-danger-fill);
  background: var(--oa-danger-fill);
  color: var(--oa-fg-on-accent);
}
.oa-parts-button:focus-visible {
  outline-offset: 2px;
}
.oa-parts-question {
  position: absolute;
  inset: 0;
  z-index: 2;
  display: grid;
  grid-template: minmax(0, 1fr) / minmax(0, 1fr);
  place-items: center;
}
.oa-parts-questionShade {
  position: absolute;
  inset: 0;
  background: var(--oa-bg-question-scrim);
}
.oa-parts-question > [role="alertdialog"] {
  max-height: calc(100% - 32px);
  grid-template-rows: auto minmax(0, 1fr) auto;
  overflow: auto;
  overflow-wrap: anywhere;
  position: relative;
  display: grid;
  gap: 20px;
  box-sizing: border-box;
  width: min(var(--question-width, 440px), calc(100% - 32px));
  padding: 20px;
  border-radius: 16px;
  background: var(--oa-bg-group);
  box-shadow: 0 0 0 1px var(--oa-border), var(--oa-shadow-popup);
  font-size: calc(14px + var(--oa-shell-font-delta));
  line-height: calc(24px + var(--oa-shell-font-delta));
}
.oa-parts-question > [data-holds="pictures"] {
  --question-width: 460px;
}
.oa-parts-question > [data-holds="lists"] {
  --question-width: 500px;
}
.oa-parts-question h2 {
  margin: 0;
  font-weight: 600;
  font-size: calc(16px + var(--oa-shell-font-delta));
  line-height: calc(24px + var(--oa-shell-font-delta));
}
.oa-parts-question p {
  margin: 2px 0 0;
  color: var(--oa-alias-label-secondary);
}
.oa-parts-answers {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
.oa-market-page[data-offline] {
  opacity: .5;
}
.oa-market-order {
  flex: none;
  width: max-content;
  min-width: 128px;
}
.oa-market-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 14px;
}
.oa-market-grid + [aria-hidden] > .oa-market-grid {
  margin-top: 14px;
}
.oa-market-card {
  isolation: isolate;
  position: relative;
  display: flex;
  flex-direction: column;
  min-width: 0;
  border-radius: 16px;
  background: var(--oa-bg-group);
  font-size: calc(13px + var(--oa-shell-font-delta));
  line-height: calc(20px + var(--oa-shell-font-delta));
  text-align: center;
  transition: box-shadow .16s, transform .16s;
}
.oa-market-card h4 {
  display: flex;
  align-items: baseline;
  justify-content: center;
  gap: 7px;
  max-width: 100%;
  margin: 0;
  font-weight: 600;
  font-size: calc(15px + var(--oa-shell-font-delta));
  line-height: calc(21px + var(--oa-shell-font-delta));
}
.oa-market-card h4 em {
  flex: none;
  color: var(--oa-alias-label-tertiary);
  font-weight: 400;
  font-size: calc(12px + var(--oa-shell-font-delta));
  font-style: normal;
}
.oa-market-card .oa-market-open {
  min-width: 0;
  overflow: hidden;
  font-weight: inherit;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.oa-market-open::after {
  content: "";
  position: absolute;
  inset: 0;
  border-radius: 16px;
}
.oa-market-card .oa-market-open:focus-visible {
  outline: none;
}
.oa-market-open:focus-visible::after {
  outline: 2px solid var(--oa-focus-ring);
  outline-offset: 2px;
}
.oa-market-bottom > *,
.oa-market-actions > * {
  position: relative;
  z-index: 1;
}
.oa-market-about {
  display: -webkit-box;
  min-height: calc(44px + 2 * var(--oa-shell-font-delta));
  margin: 0;
  overflow: hidden;
  color: var(--oa-alias-label-secondary);
  line-height: calc(22px + var(--oa-shell-font-delta));
  text-wrap: pretty;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}
.oa-market-about[data-tone="bad"] {
  color: var(--oa-danger-soft-fg);
}
.oa-market-about[data-tone="warn"] {
  color: var(--oa-attention-fg);
}
.oa-market-installed {
  align-items: center;
  height: 100%;
  box-sizing: border-box;
  padding: 26px 20px 0;
  background: radial-gradient(90% 62% at 50% 0, color-mix(in srgb, var(--oa-plugin-color) 24%, transparent), transparent), var(--oa-bg-group);
}
.oa-market-installed h4 {
  margin-top: 12px;
}
.oa-market-installed .oa-market-about {
  margin: 10px 0 20px;
}
.oa-market-card[data-dimmed] > [data-oa-plugin-tile],
.oa-market-card[data-dimmed] h4,
.oa-market-card[data-dimmed] .oa-market-about:not([data-tone]) {
  opacity: .5;
}
.oa-market-kind {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  max-width: 100%;
  overflow: hidden;
  color: var(--oa-alias-label-tertiary);
  font-size: calc(12px + var(--oa-shell-font-delta));
  white-space: nowrap;
}
.oa-market-bottom {
  display: flex;
  align-items: center;
  align-self: stretch;
  gap: 10px;
  height: 48px;
  margin: auto -20px 0;
  padding: 0 20px;
  border-radius: 0 0 16px 16px;
  background: var(--oa-bg-recess);
  color: var(--oa-alias-label-tertiary);
  font-size: calc(12px + var(--oa-shell-font-delta));
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.oa-market-bottom > span:first-child {
  z-index: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}
.oa-market-bottom button:not([role="switch"]) {
  height: 24px;
  border-radius: 7px;
  font-size: calc(12px + var(--oa-shell-font-delta));
}
.oa-market-end {
  display: flex;
  margin-inline-start: auto;
}
.oa-market-offered {
  height: 100%;
}
.oa-market-cover {
  position: relative;
  display: grid;
  flex: none;
  place-items: center;
  height: 140px;
  overflow: hidden;
  border-radius: 16px 16px 0 0;
  background: radial-gradient(120% 130% at 12% 0, color-mix(in srgb, var(--oa-plugin-color) 40%, var(--oa-bg-field)), var(--oa-bg-field) 72%);
}
.oa-market-cover > svg {
  color: var(--oa-plugin-color);
  opacity: .2;
  transform: rotate(-10deg) scale(4.3);
}
.oa-market-cover > img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  opacity: 0;
  transition: opacity .35s;
}
.oa-market-cover > img[data-loaded] {
  opacity: 1;
}
.oa-market-badge {
  position: absolute;
  inset-block-start: 12px;
  inset-inline-start: 12px;
  padding: 0 8px;
  border-radius: 7px;
  background: var(--oa-bg-badge);
  color: color-mix(in srgb, var(--oa-plugin-color) 75%, var(--oa-fg-on-accent));
  font-size: calc(12px + var(--oa-shell-font-delta));
  line-height: calc(22px + var(--oa-shell-font-delta));
}
.oa-market-overlapping {
  position: relative;
  margin: -24px auto 0;
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--oa-plugin-color) 45%, transparent), 0 0 0 4px var(--oa-bg-group);
}
.oa-market-text {
  display: flex;
  flex: 1;
  flex-direction: column;
  container-type: inline-size;
  padding: 14px 20px 20px;
}
.oa-market-text .oa-market-about {
  margin: 6px 0 16px;
}
.oa-market-text .oa-market-meta {
  margin-bottom: 18px;
}
.oa-market-meta {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 14px;
  height: calc(20px + var(--oa-shell-font-delta));
  color: var(--oa-alias-label-tertiary);
  font-size: calc(12px + var(--oa-shell-font-delta));
  font-variant-numeric: tabular-nums;
  line-height: calc(20px + var(--oa-shell-font-delta));
  white-space: nowrap;
}
.oa-market-category {
  flex: none;
  padding: 0 6px;
  border-radius: 5px;
  background: color-mix(in srgb, var(--oa-plugin-color) 15%, transparent);
  color: color-mix(in srgb, var(--oa-plugin-color) 75%, var(--oa-fg-on-accent));
  line-height: calc(18px + var(--oa-shell-font-delta));
}
.oa-market-downloads {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 3px;
}
.oa-market-author {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  min-width: 0;
  height: calc(20px + var(--oa-shell-font-delta));
  overflow: hidden;
}
.oa-market-author > span:first-child {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
}
.oa-market-date i {
  margin-inline: 4px;
  font-style: normal;
}
.oa-market-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: auto;
}
.oa-market-main {
  display: flex;
  flex: 1 0 auto;
  align-items: center;
  justify-content: center;
  min-height: 32px;
}
.oa-market-main > button {
  flex: 1;
  min-width: 0;
  padding: 0 8px;
  overflow: hidden;
  border-radius: 10px;
  font-size: calc(13px + var(--oa-shell-font-delta));
}
.oa-market-done {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--oa-alias-state-success-primary);
  font-size: calc(12px + var(--oa-shell-font-delta));
  white-space: nowrap;
}
.oa-market-done[data-quiet] {
  color: var(--oa-alias-label-tertiary);
}
.oa-market-card .oa-market-quiet,
.oa-market-row .oa-market-quiet {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  gap: 5px;
  box-sizing: border-box;
  height: 32px;
  padding: 0 8px;
  border-radius: 10px;
  background: var(--oa-alias-bg-overlay);
  color: var(--oa-alias-label-secondary);
  font-size: calc(13px + var(--oa-shell-font-delta));
  text-decoration: none;
  white-space: nowrap;
}
@container (width < 225px) {
  .oa-market-actions .oa-market-quiet span {
    display: none;
  }
}
.oa-market-actions .oa-market-quiet {
  flex: 0 1 auto;
  flex-wrap: wrap;
  align-content: flex-start;
  min-width: 32px;
  overflow: hidden;
}
.oa-market-actions .oa-market-quiet svg {
  margin-block: 9px;
}
.oa-market-actions .oa-market-quiet span {
  line-height: calc(32px + var(--oa-shell-font-delta));
}
.oa-market-placeholder {
  height: 209px;
  box-sizing: border-box;
  padding: 26px 20px;
  border-radius: 16px;
  background: var(--oa-bg-group);
  animation: breathe 1.4s ease-in-out infinite alternate;
}
.oa-market-placeholder[data-tall] {
  height: 355px;
  padding-top: 200px;
}
.oa-market-placeholder i {
  display: block;
  width: 40%;
  height: 11px;
  margin: 6px auto 12px;
  border-radius: 4px;
  background: var(--oa-border);
}
.oa-market-placeholder i:last-child {
  width: 70%;
  opacity: .6;
}
.oa-market-foot {
  display: flex;
  flex: none;
  justify-content: flex-end;
  gap: 10px;
  padding: 10px var(--settings-page-inset);
  border-top: 1px solid var(--oa-border);
  color: var(--oa-alias-label-tertiary);
  font-size: calc(12px + var(--oa-shell-font-delta));
  line-height: calc(20px + var(--oa-shell-font-delta));
  white-space: nowrap;
}
.oa-market-foot span {
  overflow: hidden;
  text-overflow: ellipsis;
}
.oa-market-plugin {
  position: relative;
  display: flex;
  flex-direction: column;
  width: min(660px, calc(100% - 32px));
  max-height: calc(100% - 48px);
  overflow: hidden;
  border-radius: 22px;
  background: var(--oa-bg-group);
  box-shadow: 0 0 0 1px var(--oa-border), var(--oa-shadow-popup);
  font-size: calc(14px + var(--oa-shell-font-delta));
}
.oa-market-hero {
  display: grid;
  flex: none;
  grid-template-columns: minmax(0, 1fr);
  justify-items: center;
  padding: 28px 48px 22px;
  background: radial-gradient(70% 100% at 50% 0, color-mix(in srgb, var(--oa-plugin-color) 34%, transparent), transparent);
  text-align: center;
}
.oa-market-hero h3 {
  display: -webkit-box;
  margin: 14px 0 0;
  overflow: hidden;
  font-weight: 650;
  font-size: calc(22px + var(--oa-shell-font-delta));
  line-height: calc(30px + var(--oa-shell-font-delta));
  overflow-wrap: anywhere;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}
.oa-market-hero p {
  max-height: 90px;
  overflow: auto;
  margin: 10px 0 0;
  line-height: calc(22px + var(--oa-shell-font-delta));
  overflow-wrap: anywhere;
}
.oa-market-hero .oa-market-meta {
  width: 100%;
  margin-top: 16px;
}
.oa-market-whose {
  display: flex;
  align-items: center;
  gap: 7px;
  margin-top: 2px;
  color: var(--oa-alias-label-secondary);
  font-size: calc(13px + var(--oa-shell-font-delta));
  line-height: calc(20px + var(--oa-shell-font-delta));
}
.oa-market-whose b {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--oa-specific-request-label);
  font-weight: 500;
}
.oa-market-whose b[data-system] {
  color: var(--oa-alias-label-primary);
}
.oa-market-rest {
  flex: 1;
  min-height: 0;
  overflow: auto;
  container-type: inline-size;
  padding: 0 24px 18px;
}
.oa-market-note {
  margin-bottom: 12px;
  padding: 10px 12px;
  border-radius: 14px;
  background: color-mix(in srgb, var(--oa-alias-state-error-primary) 10%, transparent);
  line-height: calc(22px + var(--oa-shell-font-delta));
}
.oa-market-note[data-tone="warn"] {
  background: color-mix(in srgb, var(--oa-attention) 10%, transparent);
}
.oa-market-note b,
.oa-market-note p:first-child {
  color: var(--oa-danger-soft-fg);
  font-weight: 400;
}
.oa-market-note[data-tone="warn"] b,
.oa-market-note[data-tone="warn"] p:first-child {
  color: var(--oa-attention-fg);
}
.oa-market-note p {
  margin: 0;
  color: var(--oa-alias-label-secondary);
}
.oa-market-note code {
  display: block;
  width: fit-content;
  max-width: 100%;
  max-height: 120px;
  box-sizing: border-box;
  margin-top: 6px;
  padding: 2px 6px;
  overflow: auto;
  border-radius: 5px;
  background: var(--oa-bg-field);
  font: 12px/18px var(--oa-font-family-code);
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}
.oa-market-blocks {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}
.oa-market-blocks[data-single] {
  grid-template-columns: 1fr;
}
.oa-market-blocks:empty {
  display: none;
}
.oa-market-block {
  min-width: 0;
  padding: 10px 14px 8px;
  border-radius: 14px;
  background: var(--oa-alias-bg-overlay);
}
.oa-market-block > small {
  color: var(--oa-alias-label-secondary);
  font-size: calc(12px + var(--oa-shell-font-delta));
}
.oa-market-block > div {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 32px;
  color: var(--oa-alias-label-secondary);
}
.oa-market-block b {
  color: var(--oa-alias-label-primary);
  font-weight: 600;
  font-size: calc(15px + var(--oa-shell-font-delta));
}
.oa-market-details ul {
  margin: 0;
  padding: 0;
  color: var(--oa-alias-label-secondary);
  list-style: none;
}
.oa-market-details li {
  position: relative;
  padding-inline-start: 14px;
}
.oa-market-details li::before {
  content: "";
  position: absolute;
  inset-block-start: .65em;
  inset-inline-start: 2px;
  width: 4px;
  height: 4px;
  border-radius: 50%;
  corner-shape: round;
  background: var(--oa-alias-label-tertiary);
}
.oa-market-row {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin-top: 12px;
}
.oa-market-row:empty {
  display: none;
}
.oa-market-row .oa-market-quiet,
.oa-market-row > button:not(.oa-market-quiet) {
  flex: 1;
  height: 42px;
  padding: 0 14px;
  border-radius: 12px;
  font-size: calc(14px + var(--oa-shell-font-delta));
}
.oa-market-row .oa-market-quiet[data-danger] {
  color: var(--oa-danger-soft-fg);
}
.oa-market-row > button:not(.oa-market-quiet) {
  flex: 1 0 200px;
  font-weight: 600;
  font-size: calc(15px + var(--oa-shell-font-delta));
}
.oa-market-row > button:not(.oa-market-quiet) ~ .oa-market-quiet {
  flex: none;
}
.oa-market-row[data-new] > button:not(.oa-market-quiet) {
  flex: 0 0 calc(50% - 5px);
}
.oa-market-row[data-new] > button:not(.oa-market-quiet) ~ .oa-market-quiet {
  flex: 1;
}
.oa-market-row > button:not(.oa-market-quiet):only-child {
  flex: 0 0 calc(50% - 5px);
  margin: 0 auto;
}
.oa-market-rest .oa-market-fold {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  margin: 12px auto 0;
  padding: 0 10px 0 6px;
  border-radius: 6px;
  color: var(--oa-alias-label-secondary);
}
.oa-market-fold svg {
  transition: transform .16s;
}
.oa-market-fold[aria-expanded="true"] svg {
  transform: rotate(90deg);
}
.oa-market-details {
  display: grid;
  overflow-wrap: anywhere;
  grid-template-columns: minmax(0, 1fr);
  gap: 18px 32px;
  padding: 10px 4px 6px;
  line-height: calc(24px + var(--oa-shell-font-delta));
}
.oa-market-details h4 {
  margin: 0 0 4px;
  font-weight: 600;
  font-size: calc(14px + var(--oa-shell-font-delta));
  line-height: calc(21px + var(--oa-shell-font-delta));
}
@keyframes breathe {
  to { opacity: .55; }
}
@media (hover: hover) {
  .oa-market-rest .oa-market-fold:hover {
    background: var(--oa-alias-bg-overlay);
    color: var(--oa-alias-label-primary);
  }
  .oa-market-card:hover {
    box-shadow: 0 0 0 1px color-mix(in srgb, var(--oa-plugin-color) 45%, transparent), 0 14px 30px rgba(0, 0, 0, .34);
    transform: translateY(-2px);
  }
  .oa-market-card .oa-market-quiet:hover,
  .oa-market-row .oa-market-quiet:hover {
    background: var(--oa-border);
    color: var(--oa-alias-label-primary);
  }
  .oa-market-row .oa-market-quiet[data-danger]:hover {
    background: color-mix(in srgb, var(--oa-alias-state-error-primary) 13%, transparent);
    color: var(--oa-danger-soft-fg);
  }
}
@media (width < 1040px) {
  .oa-market-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
@media (prefers-reduced-motion: reduce) {
  .oa-market-card,
  .oa-market-cover > img,
  .oa-market-fold svg {
    transition: none;
  }
  .oa-market-placeholder {
    animation: none;
  }
}
@media (hover: hover) and (prefers-reduced-motion: reduce) {
  .oa-market-card:hover {
    transform: none;
  }
}

.oa-market-options:not(:empty), .oa-market-option, .oa-market-source, .oa-market-grants ul {
  margin-top: 10px;
}
.oa-market-option {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  padding: 10px 14px;
  border-radius: 14px;
  background: var(--oa-alias-bg-overlay);
}
.oa-market-option .oa-fill {
  min-width: 120px;
  overflow-wrap: anywhere;
}
.oa-market-option input {
  width: 98px;
}
.oa-market-option small, .oa-market-source span, .oa-market-identity code, .oa-market-grants code {
  display: block;
  color: var(--oa-alias-label-secondary);
}
.oa-market-review {
  overflow: auto;
}
.oa-market-review p, .oa-market-review .oa-market-identity {
  margin-bottom: 12px;
}
.oa-market-identity code, .oa-market-grants code {
  margin: 4px 0;
  font: 12px/18px var(--oa-font-family-code);
}
.oa-market-columns {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 18px 32px;
}
.oa-gallery-tile[data-market="true"] { min-height: 290px }
.oa-gallery-tile[data-market="false"] { min-height: 257px }
.oa-market-about, .oa-market-block b { overflow-wrap: anywhere }
@container (width < 480px) {
  .oa-market-columns, .oa-market-blocks { grid-template-columns: minmax(0, 1fr) }
}
@media (height < 660px) {
  .oa-market-plugin { overflow: auto }
  .oa-market-rest { flex: none; overflow: visible }
}
@media (width < 575px) {
  .oa-market-grid { grid-template-columns: minmax(0, 1fr) }
  .oa-gallery-checked { display: none }
  .oa-gallery-bar, .oa-gallery-finder { flex-wrap: wrap }
}
`
