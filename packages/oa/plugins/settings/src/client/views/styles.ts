/** The layer the settings stand in, who draws them when it is not OpenAtelier, and what shows without a panel. */
export const settingsStyles = `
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
  animation: oa-settings-shadeIn 220ms ease;
}
.oa-settings-layer[data-leaving] .oa-settings-shade {
  animation: oa-settings-shadeOut 200ms ease forwards;
}
@keyframes oa-settings-shadeIn {
  from { opacity: 0; }
}
@keyframes oa-settings-shadeOut {
  to { opacity: 0; }
}
@media (prefers-reduced-motion: reduce) {
  .oa-settings-shade,
  .oa-settings-layer[data-leaving] .oa-settings-shade {
    animation: none;
  }
}
.oa-window .oa-settings-layer {
  max-width: 100vw;
  max-height: 100dvh;
}
.oa-settings-owner {
  position: absolute;
  z-index: 1;
  inset-block-start: 12px;
  inset-inline-start: 50%;
  display: flex;
  align-items: center;
  gap: 8px;
  max-width: calc(100vw - 24px);
  padding: 6px 8px 6px 14px;
  border: 1px solid var(--oa-border);
  border-radius: 10px;
  background: var(--oa-alias-bg-layer-1);
  box-shadow: var(--oa-shadow-popup);
  transform: translateX(-50%);
  white-space: nowrap;
}
.oa-settings-owner b {
  overflow: hidden;
  margin-inline-end: 8px;
  font-weight: 500;
  text-overflow: ellipsis;
}
.oa-settings-owner small {
  overflow: hidden;
  color: var(--oa-alias-label-secondary);
  font-size: inherit;
  text-overflow: ellipsis;
}
.oa-settings-owner button {
  flex: none;
  height: 28px;
  padding: 0 10px;
  border: 1px solid var(--oa-border-field);
  border-radius: 7px;
}
.oa-settings-owner button:enabled:hover {
  background: var(--oa-alias-interactive-bg-hover);
}
.oa-settings-rescue {
  position: relative;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  width: min(640px, calc(100vw - 24px));
  max-height: calc(100vh - 108px);
  margin-bottom: 24px;
  padding: 12px 24px 24px;
  overflow: hidden;
  border: 1px solid var(--oa-border);
  border-radius: 14px;
  background: var(--oa-alias-bg-layer-1);
  box-shadow: var(--oa-shadow-popup);
}
.oa-settings-rescue > .oa-settings-back {
  display: flex;
  flex: none;
  align-items: center;
  align-self: flex-start;
  gap: 8px;
  height: 30px;
  margin-inline-start: -8px;
  padding: 0 8px;
  border: 0;
  border-radius: 7px;
  background: none;
  color: var(--oa-alias-label-secondary);
  font: inherit;
  cursor: pointer;
}
.oa-settings-rescue > .oa-settings-back:hover {
  background: var(--oa-alias-bg-overlay);
  color: var(--oa-alias-label-primary);
}
.oa-settings-rescue > .oa-settings-title {
  flex: none;
  margin: 12px 0 20px;
  font-weight: 600;
  font-size: calc(24px + var(--oa-shell-font-delta));
  line-height: calc(32px + var(--oa-shell-font-delta));
  letter-spacing: -.025em;
}
.oa-settings-rescueContent {
  min-height: 0;
  overflow: auto;
}
.oa-setting-group:not(:first-child) {
  margin-top: 16px;
}
.oa-setting-rows {
  margin: 0;
  padding: 0;
  overflow: clip;
  border: 1px solid var(--oa-border);
  border-radius: 12px;
  background: var(--oa-bg-group);
  font-size: calc(14px + var(--oa-shell-font-delta));
  list-style: none;
}
.oa-setting {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 12px 16px;
}
.oa-setting-copy {
  flex: 1;
  min-width: 0;
}
.oa-setting-copy > b {
  font-weight: 500;
  line-height: 21px;
}
.oa-setting-description {
  margin: 4px 0 0;
  color: var(--oa-alias-label-secondary);
  line-height: 24px;
}
.oa-setting-control {
  display: flex;
  flex: none;
  gap: 8px;
}
.oa-setting-button {
  box-sizing: border-box;
  min-width: 96px;
  height: 32px;
  padding: 0 10px;
  border: 1px solid var(--oa-border-field);
  border-radius: 8px;
  background: none;
  color: inherit;
  font: inherit;
  text-align: center;
  white-space: nowrap;
  cursor: pointer;
}
.oa-setting-button:disabled {
  opacity: .5;
  cursor: default;
}
.oa-setting-button:hover:enabled {
  border-color: var(--oa-border-strong);
  background: color-mix(in srgb, var(--oa-bg-field) 50%, transparent);
}
`
