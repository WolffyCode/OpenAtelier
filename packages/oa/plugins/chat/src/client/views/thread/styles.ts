export const thread = `
.transcript { flex:1; min-height:0; overflow:auto; overscroll-behavior:contain; scrollbar-width:none; }
.column { padding:8px 0 4px; overflow-wrap:anywhere; }
.userRow { display:flex; flex-direction:column; gap:6px; align-items:flex-end; margin-bottom:16px; }
.bubble { max-width:70.2%; border-radius:20px; background:#323842; padding:10px 16px; line-height:22px; white-space:pre-wrap; }
.actions { display:flex; align-items:center; gap:20px; height:28px; color:#8e939d; font-size:12px; }
.actions button { display:grid; place-items:center; }
.userRow .actions { padding-right:7px; font-size:13px; }
.assistant .actions { margin:16px 0 11px; }
.assistant:has(+ .activity:empty) .actions { margin-bottom:0; }
.tool,.activity { font-size:13px; color:#969aa4; }
.tool { display:flex; align-items:center; gap:6px; margin:4px 0; }
.tool span { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.tool + .assistant { margin-top:12px; }
.activity { margin:16px 0; }
.duration { font-family:'JetBrains Mono Var',ui-monospace,monospace; }
.summary { height:33px; border-bottom:1px solid #3a424f; color:#8e939d; margin-bottom:16px; }
.markdown { white-space:pre-wrap; }
p,ul,ol,h3,pre { margin:0; }
.markdown > * + * { margin-top:16px; }
code,pre,.banner { font:12px/19px 'JetBrains Mono Var',ui-monospace,Menlo,'PingFang SC',monospace; }
code { padding:2px 4px; background:#323842; border-radius:4px; }
.block { border-radius:16px; background:#21252b; }
.banner button { display:grid; place-items:center; }
.banner { display:flex; align-items:center; justify-content:space-between; padding:9px 14px; font-size:11px; line-height:18px; }
pre { white-space:pre-wrap; overflow-wrap:anywhere; }
.block pre { padding:16px; }
.selector { color:#98c379; } .property { color:#e06c75; } .value { color:#c678dd; }
`
