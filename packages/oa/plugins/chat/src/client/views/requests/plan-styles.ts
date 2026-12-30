export const planStyles = `
.approval:has(> .plan-header) { border-radius:16px; }
.plan-heading { display:flex; justify-content:space-between; align-items:center; padding:12px 16px 6px; }
.plan-heading strong { font-size:15px; font-weight:500; }
.plan-expand { font-size:12px; padding-inline:8px; border-radius:6px; }
.plan-text { padding:0 24px; }
.plan-footer { padding:7px 16px 0; color:#969aa4; font-size:13px; line-height:20px; }
.plan-footer p + p { margin-top:4px; }
.plan-footer .answers { padding:12px 0 14px; color:#c7ccd6; font-size:14px; }
.plan-outline { box-shadow:inset 0 0 0 1px #3a424f; }
.plan-footer button:disabled { opacity:.55; }
.plan-brief { display:none; }
@container (max-width:560px) or (max-height:480px) {
  .plan-header:not(.plan-expanded) ~ .plan-footer:has(.plan-brief) .plan-detail { display:none; }
  .plan-header:not(.plan-expanded) ~ .plan-footer .plan-brief { display:block; }
  .approval:has(> .plan-header:not(.plan-expanded)) { margin-block:3px 6px; border-radius:12px; }
  .plan-header:not(.plan-expanded) .strip { display:none; }
  .plan-heading { background:#303b53; padding:3px 10px; color:#a9c3f2; }
  .plan-heading strong { font-size:14px; }
  .plan-text { padding:2px 12px; font-size:13px; line-height:20px; }
  .plan-text .markdown > * + * { margin-top:5px; }
  .plan-footer { padding:3px 10px 0; font-size:12px; line-height:16px; }
  .plan-footer p + p { margin-top:1px; }
  .plan-footer .answers { padding-block:4px 6px; gap:6px; font-size:13px; }
  .plan-footer .answers button { padding-inline:8px; line-height:28px; }
}
`
