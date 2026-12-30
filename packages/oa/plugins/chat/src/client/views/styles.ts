import { composer } from './composer/styles.ts'
import { pickers } from './pickers/styles.ts'
import { requests } from './requests/styles.ts'
import { thread } from './thread/styles.ts'

export const styles = `
:host { display:flex; flex-direction:column; container-type:size; color-scheme:dark;
  position:relative; isolation:isolate; width:100%; height:100%; min-height:0; overflow:hidden;
  color:#c7ccd6; font:14px/24px 'Inter Var',Inter,'PingFang SC',-apple-system,sans-serif; -webkit-font-smoothing:antialiased; }
* { box-sizing:border-box; }
[hidden] { display:none !important; }
.notice:empty, .approval:empty, .activity:empty { display:none; }
button { border:0; padding:0; color:inherit; background:none; font:inherit; cursor:pointer; }
button:disabled { cursor:default; }
button:enabled:hover { background:rgba(171,178,191,.08); }
button:focus-visible { outline:2px solid #528bff; outline-offset:1px; }
svg { flex:none; }
.allow:enabled:hover,.send:enabled:hover { background:#4a7ff0; }
.column,.feedback,.composer { width:min(640px,100% - 32px); margin-inline:auto; }
.feedback { overflow:auto; min-height:0; flex:0 1 auto; max-height:55%; overflow-wrap:anywhere; }
` + thread + composer + pickers + requests + `
@container(max-width:560px) { .hello { font-size:23px; --space:28px; } .approval { margin-inline:6px; } }
`
