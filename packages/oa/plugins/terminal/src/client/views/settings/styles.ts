/** The application settings host owns the title, scroll area and page insets. */
export const terminalSettingsStyle = `
.oa-terminal-settings {display:flex; flex-direction:column; gap:16px}
.oa-terminal-settings > section {
  overflow:hidden; border-radius:12px; border:1px solid var(--oa-alias-border-l1);
  background:var(--oa-bg-group);
}
.oa-terminal-preview {box-sizing:border-box; padding:12px 9px; overflow:hidden; pointer-events:none}
.oa-terminal-preview + .oa-setting {border-top:1px solid var(--oa-alias-border-l1)}
.oa-setting .oa-terminal-list {
  min-width:96px; height:32px; padding:0 10px; border:1px solid var(--oa-border-field); border-radius:8px;
}
.oa-setting .oa-terminal-list:enabled:hover {background:var(--oa-alias-interactive-bg-hover)}
`
