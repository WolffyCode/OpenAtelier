/** Uses the surface palette even when the surrounding application has a different theme. */
export const searchStyle = `
.oa-terminal-search {
  --fg:var(--oa-terminal-foreground);
  --bg:var(--oa-terminal-background);
  --white:var(--oa-terminal-white);
  position:absolute;z-index:12;top:8px;right:10px;
  display:flex;align-items:center;box-sizing:border-box;
  width:min(391px, calc(100% - 20px));height:34px;padding:0 4px 0 10px;
  font:12px/1.5 var(--oa-font-family-text, -apple-system, "PingFang SC", sans-serif);
  background:color-mix(in srgb,var(--bg),var(--fg) 10%);
  border:1px solid color-mix(in srgb,var(--bg),var(--fg) 30%);
  color:color-mix(in srgb,var(--fg),var(--white) 15%);
  border-radius:8px;box-shadow:0 5px 12px #0004;
}
.oa-terminal-search > svg { flex:none }
.oa-terminal-search input {
  flex:1;min-width:0;background:transparent;border:0;outline:none;
  margin:0 8px;padding:0;font:inherit;font-size:13px;
  color:color-mix(in srgb,var(--fg),var(--white) 50%);
}
.oa-terminal-search output { white-space:nowrap;margin-right:8px; }
.oa-terminal-search button {
  display:grid;place-items:center;flex:none;width:26px;height:26px;cursor:pointer;
  background:transparent;color:inherit;padding:0;border:0;border-radius:4px;
}
.oa-terminal-search button:hover { background:color-mix(in srgb,currentColor 12%,transparent) }
.oa-terminal-search button:focus-visible { outline:2px solid var(--oa-terminal-blue);outline-offset:-2px }
`
