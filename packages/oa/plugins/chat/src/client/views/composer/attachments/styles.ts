export const attachmentStyles = `
.attachment-strip { padding:12px 16px 0; max-height:max(116px,24cqh); overflow:auto; }
.detached-file { display:flex; align-items:center; gap:8px; margin-bottom:6px; font-size:12px; line-height:18px; color:#d19a66; }
.detached-file span { min-width:0; flex:1; overflow-wrap:anywhere; }
.attachment-adopt { color:#c7ccd6; flex:none; border-radius:4px; padding:2px 4px; }
.attachment-list,.saved-attachments { display:flex; align-items:center; gap:6px; flex-wrap:wrap; }
.saved-attachments { margin-top:6px; }
.attachment-item,.attachment-label,.attachment-retry { display:flex; align-items:center; gap:4px; }
.attachment-item { position:relative; max-width:100%; font-size:12px; line-height:16px; }
.attachment-slot { min-width:0; }
.attachment-label { min-width:0; max-width:100%; background:#323842; color:#c7ccd6;
  padding:5px 8px; font:12px/18px system-ui,sans-serif; border-radius:9px; }
.attachment-label svg { color:#969aa4; }
.attachment-label .attachment-name { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.attachment-item.failed { border:1px solid #ef6565; border-radius:9px; padding-right:6px; gap:7px; }
.failed .attachment-label { padding-block:4px; padding-right:1px; background:none; }
.failed .attachment-label,.failed .attachment-label svg,.attachment-errors { color:#ef6565; }
.attachment-errors:not(:empty) { margin-top:6px; font-size:12px; line-height:18px; overflow-wrap:anywhere; }
.attachment-remove,.attachment-retry { flex:none; border-radius:4px; color:#c7ccd6; }
.attachment-remove { display:grid; width:16px; height:16px; place-items:center; }
.attachment-item:not(.failed) .attachment-remove { position:absolute; right:-5px; top:-5px;
  border-radius:50%; background:#484f5a; opacity:0; }
.attachment-item:is(:hover,:focus-within) .attachment-remove { opacity:1; }
@media (hover:none) { .attachment-item:not(.failed) .attachment-remove { opacity:1; } }
.attachment-progress { width:36px; flex:none; height:5px; }
.attachment-image,.attachment-image canvas { display:block; width:56px; height:56px; border-radius:9px; object-fit:cover; }
.attachment-slot:has(.image-gone) { display:flex; align-items:center; }
.image-gone { margin-left:6px; color:#969aa4; font-size:12px; line-height:18px; }
.attachment-preview { padding:32px 12px 12px; background:#21252b; color:#c7ccd6; border:1px solid #3a404b; border-radius:12px; }
.attachment-preview::backdrop { background:#0009; }
.attachment-preview button { position:absolute; right:6px; top:4px; width:24px; height:24px; display:grid; place-items:center; }
.attachment-preview canvas { display:block; max-width:84vw; max-height:80vh; object-fit:contain; }
`
