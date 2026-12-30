export const pickers = `
.picker { position:absolute; bottom:calc(100% + 6px); right:0; z-index:5; max-width:100%; overflow:auto;
  background:#21252b; border:1px solid #3a404b; border-radius:12px; padding:7px; box-shadow:0 16px 40px rgb(0 0 0 / 60%);
  color:#c7ccd6; font-size:13px; line-height:1.5; overscroll-behavior:contain; }
.picker:focus { outline:0; }
.picker::-webkit-scrollbar,.picker ::-webkit-scrollbar { width:6px; height:6px; }
.picker::-webkit-scrollbar-thumb,.picker ::-webkit-scrollbar-thumb { border-radius:6px; background:#535c6c; }
.picker::-webkit-scrollbar-track,.picker ::-webkit-scrollbar-track { background:transparent; }
.picker .choice { width:100%; min-height:30px; border-radius:7px; color:#c7ccd6; margin-block:1px; text-align:left;
  white-space:normal; overflow-wrap:anywhere; }
.picker .choice span { color:#969aa4; margin-left:auto; font-size:11px; }
.choice[aria-pressed=true] { background:#30343b; }
.choice:focus { background:#363d49; }
.choice:disabled,.choice.unavailable { color:#858b97; }
.choice-caption { padding:4px 8px; color:#717a87; font-size:12px; overflow-wrap:anywhere; }
.choice-filter { display:block; width:100%; min-width:0; padding:6px 8px; font:inherit; color:#c7ccd6; background:#1d2026;
  border:1px solid #3a404b; border-radius:7px; margin-bottom:4px; }
.choice-filter:focus { outline:1px solid #528bff; }
.choice-reason { color:#d19a66; overflow-wrap:anywhere; padding:3px 6px; }
.picker.models { width:510px; right:0; }
.model-columns { display:grid; grid-template-columns:100px 118px 150px 94px; gap:10px; min-width:492px; }
.choice-column:nth-child(2) .choice { flex-direction:column; align-items:flex-start; justify-content:center; gap:1px; }
.choice-column .choice-reason { padding:0 0 4px; font-size:12px; }
.mode-picker { display:flex; min-width:0; }
.mode-picker .mode { height:30px; border-radius:8px; }
.mode-picker .mode span { overflow:hidden; text-overflow:ellipsis; }
.mode-picker .permissions, .folders { left:0; right:auto; width:340px; }
.permissions .choice { padding:7px; display:grid; grid-template-columns:16px minmax(0,1fr); gap:3px 8px; }
.permissions small { grid-column:2; color:#969aa4; font-size:12px; }
.permissions .danger,.mode.danger { color:#e06c75; }
.directory-picker { position:relative; }
.directory-picker .location { max-width:100%; }
.folders.below-anchor { top:100%; bottom:auto; }
.folders .choice-filter { position:sticky; top:0; }
.directory-list .choice-caption { font:11px/16px monospace; }
.folders > .choice { position:sticky; bottom:0; border-top:1px solid #3a404b; margin-top:5px; }
.folders > .choice:not(:focus,[aria-pressed=true]) { background:#21252b; }
.plan-choice { border-top:1px solid #3a404b; margin-top:5px; padding:9px 8px 4px; font-size:13px; }
.plan-line { display:flex; gap:8px; align-items:center; }
.plan-line > :last-child { margin-left:auto; }
.plan-choice small { display:block; color:#969aa4; padding-left:24px; white-space:normal; overflow-wrap:anywhere; font-size:12px; }
.plan-choice .plan-toggle { display:flex; gap:8px; align-items:center; color:#969aa4; }
.plan-toggle i { display:flex; border-radius:10px; width:32px; height:18px; padding:2px; background:#4b5362; }
.plan-toggle i::before { content:""; background:#c7ccd6; border-radius:50%; width:14px; }
.plan-toggle[aria-checked=true] i { justify-content:flex-end; background:#528bff; }
`
