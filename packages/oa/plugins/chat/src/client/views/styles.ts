import { surfaces } from './surfaces.ts'

/** Dimensions and palette from the embedded card and the dark shell theme. */
export const styles = surfaces + `
:host { display:block; color-scheme:dark; background:#21252b; min-height:100dvh; -webkit-font-smoothing:antialiased; }
* { box-sizing:border-box; }
[hidden], .statusChip:empty, .notice:empty, .approval:empty, .activity:empty { display:none; }
button { border:0; padding:0; color:inherit; background:none; font:inherit; cursor:pointer; }
button:disabled { cursor:default; }
button:enabled:hover { background:rgba(171,178,191,.08); }
button:focus-visible { outline:2px solid #528bff; outline-offset:1px; }
svg { flex:none; }
.page {
  width:min(640px, 100% - 32px); margin:auto; min-height:100dvh; padding-block:24px;
  display:flex; flex-direction:column; justify-content:safe center; gap:16px;
  color:#c7ccd6; font:14px/24px 'Inter Var',Inter,'PingFang SC',-apple-system,sans-serif;
}
.create { align-self:start; display:flex; align-items:center; height:32px; gap:7px; border-radius:8px;
  padding:0 12px; color:white; background:#396fe0; font:13px system-ui; }
.create:enabled:hover,.allow:enabled:hover,.send:enabled:hover { background:#4a7ff0; }
.card { overflow:clip; height:min(560px,100dvh - 96px); min-height:300px; --tone:#955ae0; }
.head { z-index:1; background:#282c34; }
.titleTab > svg { color:#61afef; }
.card[data-status="等你批准"] { --tone:#d19a66; }
.card[data-status="执行中"],.card[data-status="正在开"] { --tone:#56b6c2; }
.card[data-status="出错"] { --tone:#e06c75; }
@property --phase { syntax:"<angle>"; inherits:false; initial-value:4deg; }
@keyframes flow { to { --phase:364deg; } }
.card:focus-within::after,.card:not([data-status=""])[data-status]::after {
  content:""; position:absolute; inset:0; z-index:4; pointer-events:none; border-radius:inherit; padding:1.5px;
  mask:linear-gradient(black 0 0) content-box,linear-gradient(black 0 0); mask-composite:exclude;
  background:conic-gradient(from var(--phase,4deg),transparent 50%,
    color-mix(in srgb,oklch(from var(--tone) calc(l - .16) calc(c * .8) calc(h - 16)) 60%,transparent) 64%,
    oklch(from var(--tone) calc(l - .08) calc(c * .85) calc(h - 8)) 78%,
    oklch(from var(--tone) l calc(c * .85) h) 88%,
    oklch(from var(--tone) min(l + .08,.73) calc(c * .75) calc(h + 14)) 95%, transparent);
  animation:flow 8s linear infinite;
}
.card[data-status="执行中"]::after { animation-duration:4.8s; }
.card[data-status="出错"]::after { animation:none; }
@media(prefers-reduced-motion:reduce) { .card::after { animation:none!important; } }
.transcript { flex:1; min-height:0; overflow:auto; overscroll-behavior:contain; scrollbar-width:none; }
.column,.feedback,.composer { width:min(640px,100% - 32px); margin-inline:auto; }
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
.hello { margin-top:auto; }
.hello span { position:relative; }
.hello svg { stroke:currentColor; stroke-width:2; fill:none; }
.composer { flex:none; font:14px/1.5 system-ui,'PingFang SC',sans-serif; }
.draft { margin-bottom:auto; }
.draft .tray { border-radius:18px; background:#2f343e; }
.location { gap:7px; padding-inline:18px; color:#abb2bf; font-size:13.5px; }
.fixed,.location,.segment b { overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
.input { display:block; font:inherit; line-height:24px; background:none; border:0; resize:none; max-height:min(190px,24dvh); }
.input::placeholder { color:#717a87; }
.expanded .input { min-height:min(190px,24dvh); }
.draft .input { min-height:66px; padding-block:13px 4px; line-height:1.6; }
.draft .toolbar { padding:6px 9px 9px; font-size:13.5px; }
.toolbar { color:#969aa4; }
.space { flex:1; }
.mode,.segment,.choice { display:flex; align-items:center; padding:0 8px; gap:6px; white-space:nowrap; min-width:0; }
.segment { padding:0 10px; gap:7px; }
.segment b { color:#c7ccd6; font-weight:500; }
.segment svg:last-child { color:#717a87; }
.options { min-width:0; display:flex; }
.ring { width:14px; height:14px; margin:8px; border:2px solid #323842; border-radius:50%; flex:none; }
.picker { position:absolute; bottom:calc(100% + 8px); right:0; z-index:5; max-width:100%; overflow:auto;
  background:#21252b; border:1px solid #3a404b; border-radius:12px; padding:5px; box-shadow:0 16px 40px rgb(0 0 0 / 60%); }
.choice { width:100%; min-height:32px; border-radius:8px; color:#c7ccd6; }
.choice span { color:#969aa4; margin-right:auto; }
.choice[aria-pressed=true] { background:#323842; }
.send[data-action="停止"]:enabled { color:#21252b; background:#c7ccd6; }
.feedback { overflow:auto; min-height:0; flex:0 1 auto; max-height:55%; overflow-wrap:anywhere; }
.notice { color:#d19a66; line-height:18px; }
.notice span { white-space:pre-wrap; min-width:0; }
.notice button { margin-left:auto; flex:none; color:#c7ccd6; }
.approval { margin:8px 26px 12px; border:1px solid #5072ad; border-radius:20px; overflow:hidden; background:#21252b; }
.strip { padding:10px 16px; background:#303b53; color:#a9c3f2; font:13px/18px system-ui; }
.strip:before { content:''; display:inline-block; margin:0 8px 2px 0; width:6px; height:6px; border-radius:50%; background:#7aa7f5; }
.subject { padding:12px 16px 0; display:grid; gap:6px; }
.subject strong { font-weight:500; font-size:15px; }
.cwd { font-size:13px; color:#969aa4; }
.answers { padding:14px 16px; display:flex; justify-content:flex-end; gap:8px; }
.answers button { padding:0 14px; border-radius:9px; line-height:34px; }
.deny { box-shadow:inset 0 0 0 1px #3a424f; }
.allow { background:#396fe0; color:white; }
@container(max-width:560px) { .hello { font-size:23px; --space:28px; } .approval { margin-inline:6px; } }
@container(max-width:520px) { .hint,.composer:not(.draft) .mode span,.composer:not(.draft) .mode svg:last-child { display:none; } }
@container(max-width:420px) { .mode span,.mode svg:last-child,.strength,.ring { display:none; } .mode,.segment { padding-inline:4px; } }
@container(max-width:340px) { .headActions .headButton:not(:last-child) { display:none; } .titleTab { max-width:calc(100% - 65px); } .statusChip { display:none; } }
`
