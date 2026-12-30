export const queueStyles = `
.queue-bar { margin:0 12px 8px; font-size:13px; line-height:20px; border:1px solid #3a404b;
  border-radius:10px; overflow:hidden; background:#21252b; color:#c7ccd6; }
.queue-list { max-height:max(72px,32cqh); overflow:auto; }
.queue-heading,.queue-error,.queue-row { display:flex; align-items:center; width:100%; padding:0 12px; height:34px; gap:10px; }
.queue-heading,.queue-error { white-space:nowrap; color:#969aa4; }
.queue-bar strong { font-weight:500; color:#e4e7ec; }
.queue-heading svg:last-child { margin-left:auto; }
.queue-heading[aria-expanded=false] svg:last-child { transform:rotate(-90deg); }
.queue-error button { margin-left:auto; padding:2px 4px; border-radius:4px; color:#c7ccd6; }
.queue-pause { width:13px; height:13px; border:1.5px solid; border-radius:50%; display:grid; place-items:center; flex:none; margin:0 2px; }
.queue-pause::before { content:''; width:2px; height:5px; border-inline:1.5px solid; }
.queue-row { height:36px; gap:4px; padding-right:6px; }
.queue-lead { display:flex; color:#969aa4; margin-right:6px; }
.queue-row + .queue-row { border-top:1px solid #303641; }
.queue-row button { flex:none; display:grid; place-items:center; width:28px; height:28px; border-radius:6px; color:#969aa4; }
.queue-row button:disabled { opacity:.4; }
.queue-trash { width:10px; height:10px; border:1.4px solid; border-radius:0 0 2px 2px; position:relative; margin-top:2px; }
.queue-trash::before { content:''; position:absolute; left:-2px; top:-1px; width:12px; height:1px; background:currentColor; }
.queue-trash::after { content:''; position:absolute; left:2px; top:2px; height:4px; width:2px; border-inline:1px solid; box-shadow:0 -5px 0 -1px; }
.queue-body,.queue-detail,.queue-file span { min-width:0; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.queue-body { flex:1; }
.queue-from,.queue-sending { color:#969aa4; margin-right:10px; }
.queue-from svg { vertical-align:-2px; margin-right:6px; }
.queue-files,.queue-file { display:inline-flex; align-items:center; gap:4px; max-width:100%; vertical-align:middle; }
.queue-files { margin-right:6px; }
.queue-file { font-size:12px; background:#323842; line-height:22px; padding:0 5px; border-radius:5px; min-width:0; }
.queue-file:has(.attachment-image) { padding:0; flex:none; }
.queue-file .attachment-image,.queue-file .attachment-image canvas { width:24px; height:24px; border-radius:5px; }
@container(max-width:360px) {
  .queue-bar { margin-inline:4px; }
  .queue-heading,.queue-error { height:auto; min-height:34px; gap:5px; padding:6px; flex-wrap:wrap; }
  .queue-detail { order:1; width:100%; }
  .queue-row { padding-inline:6px; gap:1px; }
}
`
