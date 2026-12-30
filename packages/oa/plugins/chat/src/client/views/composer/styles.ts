import { attachmentStyles } from './attachments/index.ts'
import { queueStyles } from './queue/index.ts'

export const composer = `
${attachmentStyles}
${queueStyles}
.file-picker { position:relative; }
.file-menu { position:absolute; z-index:3; left:0; bottom:100%; min-width:190px; padding:5px;
  background:#21252b; color:#c7ccd6; border:1px solid #3a404b; border-radius:12px; }
.file-menu .choice { width:100%; padding:7px 9px; border-radius:8px; font-size:12px; }
.file-menu .choice:hover { background:#323842; }

.surface { position: relative; display: flex; flex-direction: column; border: 1px solid #3a404b; border-radius: 18px; corner-shape: round; background: #21252b; transition: border-color .2s, box-shadow .25s; }
.surface:focus-within { border-color: #4b5362; }
.input { min-height: 37px; padding: 11px 12px 2px 16px; color: #c7ccd6; outline: none; white-space: pre-wrap; overflow-wrap: anywhere; caret-color: #528bff; }
.send { border-radius: 50%; corner-shape: round; margin-left: 4px; color: #969aa4; background: rgba(171, 178, 191, .12); }
.send:enabled { background: #396fe0; color: #ffffff; cursor: pointer; }
.below:not([hidden]) { display: flex; align-items: center; gap: 12px; padding: 7px 12px 12px; line-height: 18px; color: #717a87; font-size: 12px; user-select: none; }
.hint { flex: 1; min-width: 0; overflow: hidden; text-align: right; white-space: nowrap; text-overflow: ellipsis; }
.add { border-radius: 8px; color: #969aa4; background: none; cursor: pointer; }
.notice { display: flex; align-items: flex-start; gap: 8px; padding: 4px 10px; border-radius: 9px; background: #21252b; overflow-wrap: anywhere; color: #969aa4; font-size: 12px; }
.toolbar { display: flex; align-items: center; gap: 2px; }
.toolbar { position: relative; padding: 4px 8px 8px; user-select: none; font-size: 13px; }
.send, .add { display: grid; place-items: center; flex: none; width: 30px; height: 30px; }
.hello { flex:none; height:calc(1lh + var(--space)); --space: 36px; min-height: 0; position: relative; font-size: 30px; line-height: 1.2; font-weight: 500; color: #e4e7ec; text-align: center; margin: 0 16px; letter-spacing: .2px; }
.hello svg { position: absolute; left: 50%; bottom: calc(var(--space) - 6px); transform: translateX(-50%); width: 290px; height: 210px; opacity: .055; mask-image: linear-gradient(black 30%, transparent 92%); pointer-events: none; }
.location:not([hidden]) { display: flex; align-items: center; height: 42px; padding: 0 9px; }
.fixed { display: flex; align-items: center; gap: 6px; min-width: 0; white-space: nowrap; }
.segment { height: 30px; border-radius: 9px; }
.hello { margin-top:auto; }
.hello span { position:relative; }
.hello svg { stroke:currentColor; stroke-width:2; fill:none; }
.composer { flex:none; font:14px/1.5 system-ui,'PingFang SC',sans-serif; }
.draft { margin-bottom:auto; }
.draft .tray { border-radius:18px; background:#2f343e; }
.location { gap:7px; padding-inline:18px; color:#abb2bf; font-size:13.5px; }
.fixed,.location,.segment b { overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
.input { display:block; font:inherit; line-height:24px; background:none; border:0; resize:none; max-height:min(190px,24dvh,var(--input-room,190px)); }
.input::placeholder { color:#717a87; }
.expanded .input { min-height:min(190px,24dvh,var(--input-room,190px)); }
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
.send[data-action="停止"]:enabled { color:#21252b; background:#c7ccd6; }
.notice { color:#d19a66; line-height:18px; }
.notice span { white-space:pre-wrap; min-width:0; }
.notice button { margin-left:auto; flex:none; color:#c7ccd6; }
/* With files in it, the input and the send button of a new conversation stay in view on the smallest card. */
@container(max-height:286px) {
  .hello:has(~ .draft .attachment-strip:not([hidden])) { display:none; }
  .feedback:has(+ .draft .attachment-strip:not([hidden])) { margin-top:auto; }
}
@container(max-width:280px) {
  .draft:has(.attachment-strip:not([hidden])) { width:calc(100% - 16px); }
}
.draft:has(.attachment-strip:not([hidden])) {
  @container(max-height:228px) {
    .input { min-height:37px; max-height:37px; padding-block:8px 5px; }
    .location { height:30px; }
  }
  @container(max-height:188px) {
    .location { height:24px; }
    .input { min-height:24px; max-height:24px; padding-block:1px; line-height:22px; }
    .toolbar { padding:0 8px 2px; }
    .attachment-strip { padding-top:8px; max-height:calc(100cqh - 82px); }
    .attachment-image,.attachment-image canvas { width:44px; height:44px; }
  }
}
@container(max-width:520px) { .hint,.composer:not(.draft) .mode span,.composer:not(.draft) .mode svg:last-child { display:none; } }
@container(max-width:420px) { .mode span,.mode svg:last-child,.strength,.ring { display:none; } .mode,.segment { padding-inline:4px; } }
`
