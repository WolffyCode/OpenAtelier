/** Single-tab frame, composer and greeting from OpenAtelier's card, brand and embedded chat styles. */
export const surfaces = `
.title { min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-weight: inherit; color: inherit; }
.headButton { position: relative; width: 26px; height: 26px; display: grid; place-items: center; flex: none; border: 0; border-radius: 6px; background: none; color: #8e939d; padding: 0; cursor: pointer; }
.head > .headButton { margin-left: 6px; }
.statusDot { flex: none; width: 6px; height: 6px; border-radius: 50%; corner-shape: round; background: var(--tone); box-shadow: 0 0 6px color-mix(in srgb, var(--tone) 80%, transparent); }
.statusChip { flex: none; height: 18px; display: inline-flex; align-items: center; gap: 5px; margin-left: 2px; padding: 0 7px 0 6px; border-radius: 9px; font-size: 11px; font-weight: 500; line-height: 18px; white-space: nowrap; color: color-mix(in srgb, var(--tone) 78%, #fff); background: color-mix(in srgb, var(--tone) 15%, transparent); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--tone) 30%, transparent); }
.head { position: relative; display: flex; align-items: center; flex: none; height: 38px; padding: 0 6px; border-radius: 10px 10px 0 0; overflow: hidden; font-size: 13px; line-height: 1.5; cursor: default; user-select: none; touch-action: none; container: card-head card-controls / inline-size; }
.titleTab { position: relative; display: inline-flex; align-items: center; flex: 0 1 auto; gap: 7px; padding: 0 10px 0 11px; white-space: nowrap; min-width: 0; max-width: calc(100% - 150px); font-weight: 600; }
.head::after { content: ''; position: absolute; inset: auto 0 0; z-index: 3; height: 1px; background: #343a45; pointer-events: none; }
.titleTab { align-self: center; height: 28px; border-radius: 6px; }
.titleTab { background: #303b53; box-shadow: inset 0 0 0 1px #5072ad; color: #d7dae0; }
.tabClose { flex: none; margin-left: auto; width: 14px; height: 14px; padding: 0; display: grid; place-items: center; border: 0; border-radius: 4px; background: none; color: #8e939d; font: inherit; line-height: 1; opacity: 1; }
.headActions { position: absolute; right: 6px; top: 0; height: 100%; z-index: 2; display: flex; align-items: center; gap: 2px; padding-left: 20px;  }
.card { container-type:inline-size; position: relative; display: flex; flex-direction: column; border-radius: 10px; background: #282c34; box-shadow: 0 0 0 1px #181a1f, 0 2px 6px rgba(0, 0, 0, .18), 0 10px 24px -8px rgba(0, 0, 0, .38); isolation: isolate; user-select: text; }
.card:focus-within { box-shadow: 0 0 0 1px #3a404b, 0 4px 10px rgba(0, 0, 0, .22), 0 18px 40px -10px rgba(0, 0, 0, .52); }
.card[data-status='不在线'] .statusChip { padding: 0 7px; color: #969aa4; background: #323842; box-shadow: inset 0 0 0 1px #404754; }
.surface { position: relative; display: flex; flex-direction: column; border: 1px solid #3a404b; border-radius: 18px; corner-shape: round; background: #21252b; transition: border-color .2s, box-shadow .25s; }
.surface:focus-within { border-color: #4b5362; }
.input { min-height: 37px; padding: 11px 12px 2px 16px; color: #c7ccd6; outline: none; white-space: pre-wrap; overflow-wrap: anywhere; caret-color: #528bff; }
.send { border-radius: 50%; corner-shape: round; margin-left: 4px; color: #969aa4; background: rgba(171, 178, 191, .12); }
.send:enabled { background: #396fe0; color: #ffffff; cursor: pointer; }
.below { display: flex; align-items: center; gap: 12px; padding: 7px 12px 12px; line-height: 18px; color: #717a87; font-size: 12px; user-select: none; }
.hint { flex: 1; min-width: 0; overflow: hidden; text-align: right; white-space: nowrap; text-overflow: ellipsis; }
.add { border-radius: 8px; color: #969aa4; background: none; cursor: pointer; }
.notice { display: flex; align-items: flex-start; gap: 8px; padding: 4px 10px; border-radius: 9px; background: #21252b; overflow-wrap: anywhere; color: #969aa4; font-size: 12px; }
.toolbar { display: flex; align-items: center; gap: 2px; }
.toolbar { position: relative; padding: 4px 8px 8px; user-select: none; font-size: 13px; }
.send, .add { display: grid; place-items: center; flex: none; width: 30px; height: 30px; }
.hello { flex:none; height:calc(1lh + var(--space)); --space: 36px; min-height: 0; position: relative; font-size: 30px; line-height: 1.2; font-weight: 500; color: #e4e7ec; text-align: center; margin: 0 16px; letter-spacing: .2px; }
.hello svg { position: absolute; left: 50%; bottom: calc(var(--space) - 6px); transform: translateX(-50%); width: 290px; height: 210px; opacity: .055; mask-image: linear-gradient(black 30%, transparent 92%); pointer-events: none; }
.location { display: flex; align-items: center; height: 42px; padding: 0 9px; }
.fixed { display: flex; align-items: center; gap: 6px; min-width: 0; white-space: nowrap; }
.segment { height: 30px; border-radius: 9px; }
`
