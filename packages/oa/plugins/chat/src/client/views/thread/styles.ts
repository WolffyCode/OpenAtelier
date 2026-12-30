import { detailStyles } from './details/styles.ts'

export const thread = `
.transcript { flex:1; min-height:0; overflow:auto; overscroll-behavior:contain; scrollbar-width:none; }
.column { padding:8px 0 4px; overflow-wrap:anywhere; }
.older { display:block; margin:0 auto 20px; padding:4px 12px; border-radius:8px; background:#323842; color:#b9bfca; font-size:12px;
  line-height:18px; max-width:calc(100% - 32px); overflow-wrap:anywhere; }
.older:disabled { opacity:.6; }
/* It takes no room, so nothing moves as it comes and goes. */
.to-end { position:sticky; bottom:12px; z-index:1; display:grid; place-items:center; width:34px; height:34px; margin:-34px auto 0;
  border:1px solid #3a424f; border-radius:50%; background:#323842; color:#e6e9ef; box-shadow:0 4px 14px rgba(0,0,0,.3); }
.to-end:enabled:hover { background:#3a404b; }
.part { content-visibility:auto; }
.userRow { display:flex; flex-direction:column; gap:6px; align-items:flex-end; margin-bottom:16px; }
.sent-files { display:flex; flex-wrap:wrap; align-items:center; justify-content:flex-end; gap:6px; max-width:100%; color:#b9bfca; font-size:12px; line-height:18px; }
.sent-files > span { display:flex; align-items:center; gap:5px; min-width:0; padding:4px 9px; border:1px solid #3a424f; border-radius:8px;
  overflow-wrap:anywhere; }
.sent-files .sent-picture:has(.attachment-image) { padding:0; border:0; }
.bubble { max-width:70.2%; border-radius:20px; background:#323842; padding:10px 16px; line-height:22px; white-space:pre-wrap; }
.actions { display:flex; align-items:center; gap:20px; height:28px; color:#8e939d; font-size:12px; }
.actions button { display:grid; place-items:center; }
.userRow .actions { padding-right:7px; font-size:13px; }
.assistant .actions { margin:16px 0 11px; }
.assistant:has(+ .activity:empty) .actions { margin-bottom:0; }
/* Hidden actions keep their height so the text below never moves. The activity line takes that place under the last reply. */
.unfinished .actions { visibility:hidden; }
.unfinished:has(+ .activity:not(:empty)) .actions { display:none; }
.activity { font-size:13px; color:#969aa4; }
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
.code-box { border:1px solid #3a424f; border-radius:16px; background:#21252b; color:#abb2bf; overflow:clip;
  font:11px/19px 'JetBrains Mono Var',ui-monospace,Menlo,'PingFang SC',monospace; }
.code-head { display:flex; align-items:center; justify-content:space-between; gap:8px; min-height:42px; padding:9px 14px 9px 22px;
  color:#969aa4; line-height:18px; }
.code-head span { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.code-head button { display:grid; place-items:center; }
.code-scroll { padding:6px 0 18px; overflow-x:auto; scrollbar-width:thin; scrollbar-color:rgba(78,86,102,.55) transparent; }
/* All lines are as wide as the longest, so their color reaches the edge when scrolled. */
.code-lines { width:max-content; min-width:100%; }
.code-lines > div { min-height:19px; padding:0 22px; white-space:pre; }
.code-lines u { text-decoration:none; color:#969aa4; }
.code-lines .added { background:rgba(140,194,101,.16); box-shadow:inset 3px 0 0 #8cc265; }
.code-lines .added u { color:#8cc265; }
.code-lines .removed { background:rgba(224,85,97,.16); box-shadow:inset 3px 0 0 #e05561; }
.code-lines .removed u { color:#e05561; }
.code-lines .gap,.code-lines .note { color:#969aa4; }
.code-lines .file { color:#e6e9ef; }
.code-rest { position:sticky; left:0; display:block; padding:0 22px; color:#969aa4; font:11px/19px 'Inter Var',Inter,'PingFang SC',sans-serif; }
.selector { color:#98c379; } .property { color:#e06c75; } .value { color:#c678dd; }
` + detailStyles
