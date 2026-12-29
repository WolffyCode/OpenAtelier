/** Settings geometry shared by the shell and plug-in views. */
export const settingsStyle = `
.oa-setting, .oa-setting *, .oa-choice-menu {box-sizing:border-box}
.oa-setting {
  display:flex; align-items:center; gap:16px; padding:12px 16px; color:var(--oa-alias-label-primary);
  background:var(--oa-bg-group); font:14px/24px var(--oa-font-family-text); -webkit-font-smoothing:antialiased;
}
.oa-setting-group {
  overflow:hidden; border-radius:12px; border:1px solid var(--oa-alias-border-l1); background:var(--oa-bg-group);
}
.oa-setting .oa-setting-action {
  display:grid; place-items:center; min-width:96px; height:32px; padding:0 10px; border:1px solid var(--oa-border-field); border-radius:8px;
}
.oa-setting .oa-setting-action:enabled:hover {background:var(--oa-alias-interactive-bg-hover)}
.oa-setting + .oa-setting {border-top:1px solid var(--oa-alias-border-l1)}
.oa-setting-copy {flex:1; min-width:0; overflow-wrap:anywhere}
.oa-setting-title {display:flex; align-items:center; gap:4px; font-weight:500}
.oa-setting-description {color:var(--oa-alias-label-secondary); margin-top:4px}
.oa-setting-control {flex:0 1 192px; min-width:0; display:flex; justify-content:flex-end; align-items:center; gap:8px}
.oa-setting :is(button,input) {font:inherit; color:inherit; margin:0}
.oa-setting button {padding:0; border:0; cursor:pointer; background:none}
.oa-setting :disabled {cursor:default; opacity:.5}
.oa-setting button:focus-visible,.oa-setting .oa-setting-number:focus-within {
  outline:var(--oa-focus-ring-width) solid var(--oa-focus-ring); outline-offset:2px;
}
.oa-setting .oa-setting-reset:not([hidden]) {
  display:grid; flex:none; place-items:center; width:24px; height:24px; border-radius:5px; color:var(--oa-alias-label-secondary);
}
.oa-setting .oa-setting-reset:hover,.oa-setting .oa-setting-step:enabled:hover {background:var(--oa-alias-interactive-bg-hover)}
.oa-setting .oa-setting-select,.oa-setting .oa-setting-number {
  display:flex; align-items:center; background:var(--oa-bg-field); border:1px solid var(--oa-border-field); height:32px; border-radius:8px;
}
.oa-setting .oa-setting-select {padding:0 8px 0 12px; width:100%; gap:8px; justify-content:space-between}
.oa-setting-select span {overflow:hidden; text-overflow:ellipsis; white-space:nowrap}
.oa-setting-select svg {flex:none; color:var(--oa-alias-label-secondary)}
.oa-setting .oa-setting-select:enabled:hover,.oa-setting-number:hover {border-color:var(--oa-border-strong)}
.oa-setting-number {width:112px; max-width:100%}
.oa-setting .oa-setting-number input {
  flex:1; min-width:0; width:0; border:0; background:none; appearance:textfield; outline:none; padding:0;
  font:14px/1 var(--oa-font-family-code); text-align:right;
}
.oa-setting-number input::-webkit-inner-spin-button,.oa-setting-number input::-webkit-outer-spin-button {appearance:none;margin:0}
.oa-setting-unit {flex:none; font-size:13px; margin:0 4px; color:var(--oa-alias-label-secondary)}
.oa-setting .oa-setting-step {flex:none; width:20px; height:26px; border-radius:5px; color:var(--oa-alias-label-secondary)}
.oa-setting .oa-setting-step:disabled {opacity:.3}
.oa-setting .oa-setting-switch {
  width:32px; height:18px; border-radius:9px; background:var(--oa-border-strong); padding:1px; flex:none;
}
.oa-setting-switch::after {content:'';display:block; width:16px; height:16px; border-radius:50%; background:var(--oa-alias-switch-thumb)}
.oa-setting .oa-setting-switch[aria-checked=true] {background:var(--oa-accent-fill)}
.oa-setting-switch[aria-checked=true]::after {transform:translateX(14px); background:var(--oa-fg-on-accent)}
@media (prefers-reduced-motion:no-preference) {
  .oa-setting-switch::after {transition:transform .16s}
  .oa-setting .oa-setting-switch {transition:background .16s}
}
.oa-menu.oa-choice-menu {padding:4px; overscroll-behavior:contain}
.oa-menu.oa-choice-menu > button {height:28px; border-radius:6px; font-size:14px}
.oa-menu.oa-choice-menu > button + button {margin-top:2px}
.oa-menu.oa-choice-menu :is(svg,i) {order:1}
`
