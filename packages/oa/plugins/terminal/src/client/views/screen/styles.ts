import base from '@xterm/xterm/css/xterm.css'

const sheet = new CSSStyleSheet()
sheet.replaceSync(`${base}
.oa-terminal-screen {
  background-color: var(--oa-terminal-background);
  -webkit-font-smoothing: antialiased;
  position: relative;
  box-sizing: border-box;
  width: 100%; height: 100%;
  overflow: hidden;
  padding: 2px 5px;
}
.oa-terminal-screen .xterm .composition-view {
  color: var(--oa-terminal-foreground);
  background: var(--oa-terminal-background);
  text-decoration: underline;
}
.oa-terminal-screen .xterm .xterm-viewport { background-color: inherit }
.oa-terminal-screen .xterm { background-color: inherit }
`)
let mounts = 0

/** @param grid - xterm's own screen. @returns Release of the shared rules and this renderer's generated rules. */
export function installStyles(grid: HTMLElement) {
  const dynamic = new CSSStyleSheet()
  if (mounts++ === 0) document.adoptedStyleSheets.push(sheet)
  document.adoptedStyleSheets.push(dynamic)
  const rowColors = new MutationObserver((records) => {
    for (const { addedNodes } of records) {
      for (const node of addedNodes) {
        if (!(node instanceof HTMLSpanElement)) continue
        // xterm sets true color and selection via style attributes, disallowed by style-src.
        const source = node.getAttribute('style')
        if (source) node.style.cssText = source
      }
    }
  })
  // A renderer switch replaces xterm's style nodes. Keep their rules out of inline stylesheets.
  const observer = new MutationObserver(sync)
  function sync() {
    observer.disconnect()
    rowColors.disconnect()
    const rows = grid.querySelector('.xterm-rows')
    if (rows) rowColors.observe(rows, { childList: true, subtree: true })
    observer.observe(grid, { childList: true })
    const styles = Array.from(grid.querySelectorAll(':scope > style'))
    for (const style of styles) observer.observe(style, { childList: true })
    dynamic.replaceSync(styles.map(style => style.textContent).join('\n'))
  }
  sync()
  return () => {
    observer.disconnect()
    rowColors.disconnect()
    mounts--
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter(s => s !== dynamic && (s !== sheet || mounts > 0))
  }
}
