export const detailStyles = `
.compaction { display:flex; align-items:center; justify-content:center; gap:6px; margin:12px 0; font-size:12px; line-height:18px; color:#969aa4; }
.compaction::before,.compaction::after { content:''; height:1px; flex:1; background:#3a424f; }
.message-source { display:flex; gap:4px; align-items:center; max-width:100%; color:#8e939d; font-size:12px; line-height:18px; }
.message-source :is(button,span) { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:#c7ccd6; }
.detail-row { padding-bottom:4px; font-size:13px; color:#969aa4; }
.detail-toggle { display:flex; overflow:hidden; align-items:center; width:100%; text-align:left; height:24px; white-space:nowrap; }
.detail-toggle > svg { margin-right:6px; }
.detail-preview { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:pre; }
.detail-row:not(.detail-fetch) .detail-toggle[aria-expanded=true] .detail-preview { display:none; }
.detail-body { padding:6px 0; overflow-wrap:anywhere; }
.detail-body:has(> .detail-thought) { display:flex; align-items:flex-start; gap:8px; padding-left:20px; }
.detail-thought { flex:1; min-width:0; white-space:pre-wrap; }
.detail-copy { flex:none; display:grid; place-items:center; min-height:18px; font:12px/18px system-ui,sans-serif; }

.detail-row[data-status=failed] .detail-toggle { color:#e06c75; }
.detail-field { display:flex; gap:8px; white-space:pre-wrap; }
.detail-field > span { min-width:0; }
.detail-list { min-width:0; }
.detail-key { flex:none; color:#969aa4; }
.detail-body > * + * { margin-top:6px; }
.detail-body > .detail-copy { margin-top:0; }
.detail-body .code-scroll { max-height:280px; overflow:auto; }
.code-head .detail-wrap { margin-left:auto; flex:none; }
.detail-wrap[aria-pressed=true] { color:#61afef; }
.code-lines.detail-wrapped { width:100%; }
.code-lines.detail-wrapped > div { white-space:pre-wrap; overflow-wrap:anywhere; }

.detail-link { color:#61afef; cursor:pointer; text-underline-offset:3px; border-radius:3px; }
.detail-link:hover { text-decoration:underline; }
.detail-link:focus-visible { outline:2px solid #528bff; outline-offset:1px; }
.detail-link code { color:inherit; }
.detail-link[data-failed] { color:#e06c75; }
.detail-image { display:inline-block; max-width:100%; vertical-align:top; color:#969aa4; }
.detail-image .attachment-image, .detail-image .attachment-image canvas { width:auto; height:auto; max-width:100%; max-height:320px; border-radius:12px; }

.detail-table { position:relative; max-width:100%; width:fit-content; margin-block:24px 20px; }
.detail-grid { overflow-x:auto; border:1px solid #3a424f; border-radius:12px; scrollbar-width:thin; }
.detail-grid table { border-spacing:0; line-height:22px; font-size:14px; }
.detail-grid :is(td,th) { padding:7px 14px; text-align:left; vertical-align:top; border:solid #3a424f; border-width:0 1px 1px 0;
  max-width:340px; overflow-wrap:anywhere; }
.detail-grid :is(td,th):last-child { border-right:0; }
.detail-grid tbody tr:last-child td { border-bottom:0; }
.detail-grid th { background:#323842; font-weight:600; color:#e4e7ec; white-space:nowrap; }
.detail-grid [data-align=center] { text-align:center; }
.detail-grid [data-align=right] { text-align:right; }
.detail-grid tbody tr:hover td { background:#2c313a; }
.detail-table > .detail-copy { position:absolute; top:-21px; right:0; opacity:0; }
.detail-table:is(:hover,:focus-within) > .detail-copy { opacity:1; }
`
