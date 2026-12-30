/** Shell menus, confirmation and reversible actions share the V2 surface tokens. */
export const popupStyle = `
.oa-menu,.oa-dialog,.oa-toast { font:13px/1.4 var(--oa-font-family-text); color:var(--oa-alias-menu-label);
  border:0; background:var(--oa-menu-surface-fill); box-shadow:var(--oa-alias-menu-shadow); border-radius:8px; }
.oa-menu {position:fixed; z-index:11000; padding:5px; min-width:min(var(--oa-menu-width,200px),100vw - 16px);
  max-width:calc(100vw - 16px); max-height:calc(100dvh - 16px); overflow:auto; outline:none;}
.oa-menu > button,.oa-dialog button,.oa-toast button {display:flex; align-items:center; justify-content:center; gap:8px;
  padding:0 10px; height:28px; border-radius:5px; background:none; color:inherit; font:inherit; border:0; cursor:pointer;}
@keyframes oa-menu-enter {from{opacity:0;transform:translateY(-3px)}}
@media(prefers-reduced-motion:no-preference){.oa-menu {animation:oa-menu-enter 110ms var(--oa-ease)}}
.oa-menu-heading {height:22px;display:flex;align-items:center;gap:8px;padding:0 8px;color:#969aa4;font-size:11px;font-weight:600}
.oa-menu .oa-menu-heading svg {width:12px;color:#8e939d}
.oa-menu > button {height:26px;padding:0 8px;width:100%;text-align:left;outline:none;justify-content:start;}
.oa-menu button:is(:focus,:hover):enabled,.oa-dialog button:hover,.oa-toast button:hover {background:var(--oa-alias-menu-hover)}
.oa-menu :is(i,svg){color:var(--oa-alias-menu-icon);flex:none;width:16px}
.oa-menu span {flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.oa-menu small {color:#969aa4;font-size:11.5px;padding-left:8px}
.oa-menu .oa-menu-key {padding-left:16px;font-family:var(--oa-font-family-keys)}
.oa-menu button:disabled {opacity:1;color:var(--oa-alias-label-tertiary);cursor:default}
.oa-menu button:disabled svg {opacity:.45}
.oa-menu .danger {color:var(--oa-danger-soft-fg)}
.oa-menu hr {border:0;border-top:1px solid var(--oa-alias-menu-separator);margin:4px 6px}
.oa-menu:has(> .oa-picker) {padding:12px 14px;border-radius:14px;box-sizing:border-box;min-width:0}
.oa-picker {width:min(250px, 100vw - 46px);color:var(--oa-alias-label-primary)}
.oa-picker-title,.oa-picker-heading {font-size:11px;padding:0 10px 8px;color:var(--oa-alias-label-secondary)}
.oa-picker-heading {padding:9px 10px 4px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
  font-family:var(--oa-font-family-code,monospace);color:var(--oa-alias-label-tertiary)}
.oa-picker input {box-sizing:border-box;width:100%;height:29px;padding:0 10px;margin-bottom:7px;color:inherit;
  border:1px solid var(--oa-alias-menu-separator);border-radius:8px;background:rgb(0 0 0 / 15%);font:inherit;outline:none}
.oa-picker input:focus {border-color:var(--oa-accent-fill)}
.oa-picker-list {max-height:min(202px, 100dvh - 112px);overflow:auto}
.oa-picker-list button {display:flex;align-items:center;width:100%;gap:9px;height:32px;padding:0 10px;border:0;
  border-radius:9px;background:none;color:inherit;font:inherit;text-align:left;cursor:pointer;outline:none}
.oa-picker-list svg {width:15px}
.oa-dialog {width:min(400px,100vw - 32px);padding:20px;box-shadow:var(--oa-shadow-dialog);background:#282c34}
.oa-dialog::backdrop {background:var(--oa-scrim)}
.oa-dialog strong {font-size:15px;overflow-wrap:anywhere}
.oa-dialog p {white-space:pre-wrap;overflow-wrap:anywhere;max-height:50dvh;overflow:auto}
.oa-dialog footer {display:flex;justify-content:flex-end;gap:10px;padding-top:8px}
.oa-dialog .accent {background:var(--oa-accent-fill);color:white}
.oa-dialog .accent:hover {background:var(--oa-accent-fill-hover)}
.oa-dialog .danger {background:var(--oa-danger-fill);color:white}
.oa-dialog .danger:hover {background:var(--oa-danger-fill-hover)}
.oa-toasts {position:fixed;left:50%;transform:translateX(-50%);bottom:calc(var(--oa-clip-bottom,40px) + 12px);
  max-width:calc(100vw - 16px);display:flex;flex-direction:column;align-items:center;gap:8px;z-index:10900}
.oa-toast {display:flex;gap:8px;align-items:center;padding:4px 6px 4px 14px;overflow-wrap:anywhere;max-width:100%}
.oa-toast button {color:var(--oa-tone-primary);flex:none}
.oa-toast button:last-child {padding:0 6px;color:#969aa4}
.oa-choice-menu {box-sizing:border-box}
.oa-menu.oa-choice-menu {padding:4px; overscroll-behavior:contain}
.oa-menu.oa-choice-menu > button {height:28px; border-radius:6px; font-size:14px}
.oa-menu.oa-choice-menu > button + button {margin-top:2px}
.oa-menu.oa-choice-menu :is(svg,i) {order:1}
`
