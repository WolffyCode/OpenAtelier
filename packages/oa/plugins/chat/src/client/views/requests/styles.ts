import { planStyles } from './plan-styles.ts'

export const requests = `
.feedback:has(.approval:not(:empty)) { display:flex; flex-direction:column; overflow:hidden; max-height:100%; }
.feedback .notice { flex:none; max-height:min(44px,var(--notice-room,44px)); overflow:auto; }
.request-list { display:contents; }
.approval.settling > * { pointer-events:none; }
.approval[aria-busy=true] button:disabled { opacity:.45; }
.feedback,.approval { outline:none; }
.failure { margin:0; color:#d19a66; font-size:12px; line-height:18px; white-space:pre-wrap; }
.approval { display:flex; flex-direction:column; min-height:0; margin:8px 26px 12px; border:1px solid #5072ad; border-radius:20px; overflow:hidden; background:#21252b; }
.approval > :not(.request-body) { flex:none; }
.request-body { min-height:0; overflow:auto; }
.request-body::-webkit-scrollbar { width:6px; }
.request-body::-webkit-scrollbar-thumb { border-radius:6px; background:#535c6c; }
.request-body::-webkit-scrollbar-track { background:transparent; }
.strip { padding:10px 16px; background:#303b53; color:#a9c3f2; font:13px/18px system-ui; }
.strip:before { content:''; display:inline-block; margin:0 8px 2px 0; width:6px; height:6px; border-radius:50%; background:#7aa7f5; }
.approval-name { display:none; }
.answers button[data-variant=secondary] { background:transparent; box-shadow:inset 0 0 0 1px #5072ad; }
.answers button[data-variant=danger] { background:transparent; box-shadow:inset 0 0 0 1px #3a424f; }
.answers button { max-width:100%; overflow-wrap:anywhere; }
.subject { grid-template-columns:minmax(0,1fr); padding:12px 16px 0; display:grid; gap:6px; }
.subject strong { font-weight:500; font-size:15px; }
.approval.unreadable { border-color:#3a424f; }
.raw-heading { background:#303640; padding:6px 14px; color:#969aa4; }
.raw-question { padding:10px 14px; }
.question-head { display:flex; align-items:flex-start; gap:4px; padding:18px 20px 0 24px; }
.question-head > div { flex:1; min-width:0; margin-right:12px; max-height:5em; overflow:auto; }
.question-head small { display:block; font-size:11px; color:#969aa4; line-height:16px; margin-bottom:5px; }
.question-head strong { display:block; font-size:16px; font-weight:500; line-height:22px; }
.question-head button,.question-foot button:not(.allow) { flex:none; display:grid; place-items:center; width:24px; height:24px; color:#969aa4; border-radius:6px; }
.question-head:has([aria-expanded=false]) { padding-bottom:14px; }
.question-fold[aria-expanded=false] svg { transform:rotate(180deg); }
.question-options { padding:12px; overscroll-behavior:contain; }
.question-option { display:flex; gap:8px; align-items:flex-start; width:100%; text-align:left; min-height:40px; padding:7px; border:1px solid transparent; border-radius:12px; }
.question-option[role=radio][aria-checked=true],.question-option:focus-within { border-color:#3a424f; background:rgba(171,178,191,.08); }
.question-option i { flex:none; display:grid; place-items:center; width:20px; height:20px; margin-top:2px; color:#969aa4; font:500 12px/18px system-ui; }
.question-option .question-box { width:14px; height:14px; margin:5px 3px 0; border:1px solid #4b5362; border-radius:4px; color:transparent; }
.question-option[aria-checked=true] .question-box,.own:has(input:not(:placeholder-shown)) .question-box { background:#c7ccd6; color:#21252b; border-color:#c7ccd6; }
.question-option span { display:flex; flex-wrap:wrap; gap:0 6px; align-items:baseline; min-width:0; }
.question-option b { font-weight:500; }
.question-option small { font-size:13px; line-height:20px; color:#969aa4; }
.question-option pre { width:100%; }
.question-input { min-width:0; flex:1; font:inherit; background:none; border:none; color:inherit; padding:0; outline:none; }
.question-input::placeholder { color:#717a87; }
.question-foot { display:flex; align-items:center; gap:6px; padding:6px 24px 10px 18px; }
.question-prev svg { transform:rotate(90deg); }
.question-next svg { transform:rotate(-90deg); }
.question-count { white-space:nowrap; color:#969aa4; font-weight:500; }
.question-missing { flex:1; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; text-align:right; color:#969aa4; font-size:12px; }
.question-missing,.question-kept { margin-right:6px; }
.question-kept { padding-left:6px; color:#969aa4; font-size:12px; line-height:16px; }
/* Beside the pager and what is missing there is no room left, so it takes its own line. */
.question-foot:has(.question-count) { flex-wrap:wrap; }
.question-count ~ .question-kept { order:-1; flex:0 0 100%; margin-right:0; }
.question-foot .allow { flex:none; margin-left:auto; padding:0 14px; line-height:36px; border-radius:9px; }
.question-foot button:disabled { opacity:.42; }
/* A long draft gives way to the request. It scrolls in the line that is left, so that some of the conversation stays in sight. */
@container(max-height:480px) {
  .feedback:has(.approval:not(:empty)) + .composer .input { min-height:37px; max-height:37px; }
}
.feedback.covered { position:absolute; inset:0; z-index:2; width:auto; max-height:none; padding:4px; background:#282c34; }
.feedback.covered .approval { flex:0 1 auto; margin:0; overflow:auto; overscroll-behavior:contain; border-radius:12px; }
.feedback.covered .approval::-webkit-scrollbar { width:6px; }
.feedback.covered .approval::-webkit-scrollbar-thumb { border-radius:6px; background:#535c6c; }
.feedback.covered .approval > .request-body { flex:none; overflow:visible; }
.feedback.covered > .notice { max-height:26px; }
.feedback.covered:has(.plan-expanded) { padding:0; }
.feedback.covered .approval:has(> .plan-expanded) { flex:1; border-radius:0; }
.feedback.covered .approval > .plan-expanded + .plan-text { flex:1 0 auto; }
.feedback.covered:not(:has(.plan-expanded)) {
  .approval > .plan-footer { display:contents; }
  /* What a button leads to is read before the plan. There is no input box to point at. */
  .plan-footer > p { padding:2px 10px 0; color:#969aa4; font-size:12px; line-height:16px; }
  .plan-footer > p:not(.plan-brief,.plan-detail) { display:none; }
  .plan-footer > p ~ .answers,.plan-header ~ .request-body { order:1; }
  .request-list:not(.multiple) .answers,.request-list:not(.multiple) .question-foot { position:sticky; bottom:0; background:#21252b; }
  .approval .answers { padding:3px 10px 4px; gap:3px; }
  .approval .answers button { line-height:24px; }
  .approval .plan-heading { padding-block:0; }
}
@container (max-width:520px) or (max-height:480px) {
  .question-head { padding:8px 12px 0; }
  .question-head small { margin-bottom:1px; }
  .question-options { padding:3px 6px; }
  .question-option { min-height:30px; padding:2px 5px; }
  .question-foot { padding:4px 12px 6px 6px; gap:3px; }
  .question-missing,.question-kept { margin-right:9px; }
  .question-foot .allow { line-height:30px; }
}
.cwd { font-size:13px; color:#969aa4; }
.answers { padding:14px 16px; display:flex; justify-content:flex-end; flex-wrap:wrap; gap:8px; }
.answers button { padding:0 14px; border-radius:9px; line-height:34px; }
.deny { box-shadow:inset 0 0 0 1px #3a424f; }
.allow { background:#396fe0; color:white; }
` + planStyles + `
.request-list.multiple { display:flex; flex-direction:column; min-height:0; overflow:auto;
  padding:6px 0 12px; gap:8px; scrollbar-width:thin; overscroll-behavior:contain; }
.feedback .multiple .approval { flex:none; margin-block:0; border-radius:12px; overflow:clip; }
.multiple .request-body { max-height:12em; }
.feedback.covered .multiple .request-body { max-height:none; }
.feedback.covered .multiple .approval { margin:0; }
.multiple:has(.plan-expanded) { display:contents; }
.multiple:has(.plan-expanded) .approval:not(:has(.plan-expanded)) { display:none; }
.feedback.covered .multiple .approval:has(.plan-expanded) { overflow:auto; flex:1; }
@container (max-width:520px) or (max-height:480px) {
  .request-list.multiple { gap:6px; padding-block:3px 6px; }
  .multiple .operation .strip { display:flex; align-items:center; padding:5px 10px; gap:6px; }
  .multiple .operation .strip:before { flex:none; margin:0; }
  .multiple .approval-name { display:block; min-width:0; font-weight:500; }
  .multiple .approval-status { margin-left:auto; font-size:12px; white-space:nowrap; }
  .multiple .approval[aria-busy=false] .approval-status,.multiple .subject > strong { display:none; }
  .multiple .subject,.multiple .raw-question { padding:3px 10px; line-height:18px; gap:2px; font-size:13px; }
  .multiple .cwd { font-size:12px; }
  .multiple .operation .answers { gap:6px; align-items:center; padding:5px 8px; min-width:0; }
  .multiple .operation .answers button { line-height:26px; padding-inline:9px; font-size:13px; }
  .multiple .raw-heading { padding:4px 10px 0; line-height:18px; background:none; font-size:13px; }
  .multiple .raw-question { padding-block:5px; }
}
@container (min-width:380px) and ((max-width:520px) or (max-height:480px)) {
  .multiple .operation { display:grid; grid-template-columns:minmax(0,1fr) fit-content(48%); }
  .multiple .operation .strip { grid-column:1/-1; }
  .multiple .operation .subject { align-content:center; padding-right:2px; }
  .multiple .unreadable { display:grid; grid-template-columns:auto minmax(0,1fr); }
  .multiple .raw-heading { padding:6px 0 6px 10px; }
  .multiple .raw-question { padding-block:6px; }
  .multiple .raw-end { display:none; }
}
`
