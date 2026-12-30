import { diffView } from '../../src/client/views/thread/diff.ts'
import type { EditDetail } from '../../src/client/views/thread/diff-lines.ts'
import { styles } from '../../src/client/views/styles.ts'

export function show(detail: Omit<EditDetail, 'type'>, width: number) {
  const host = document.createElement('div')
  host.className = 'host'
  host.style.width = width + 'px'
  host.style.height = '600px'
  const shadow = host.attachShadow({ mode: 'open' })
  const sheet = new CSSStyleSheet()
  sheet.replaceSync(styles)
  shadow.adoptedStyleSheets = [sheet]
  const start = performance.now()
  shadow.append(diffView({ type: 'edit', ...detail }))
  document.body.style.background = '#282c34'
  document.body.replaceChildren(host)
  void host.offsetHeight
  return performance.now() - start
}
