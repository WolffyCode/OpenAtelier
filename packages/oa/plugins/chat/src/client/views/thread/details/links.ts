import { element } from '../../elements.ts'
import type { RowContext } from './types.ts'

type Target = { url: string } | { path: string; line?: number | undefined }

/** `a.ts:12`, `a.ts:12:3`, `a.ts:12-20` and `a.ts(12,3)`, as editors and compilers write them. */
const lineMark = /^(.+?)(?::(\d+)(?::\d+)?(?:-\d+(?::\d+)?)?|\((\d+)(?:,\d+)?(?:-\d+(?:,\d+)?)?\))$/
const lineFragment = /^L(\d+)/i
const dragDistance = 4
const scheme = /^[a-z][a-z\d+.-]+:/i
const isWeb = (address: string) => /^https?:\/\/[^/]/i.test(address)
const isHost = (path: string) => /^(localhost|\d+(\.\d+){3})$/i.test(path)

function decoded(address: string) {
  try {
    return decodeURIComponent(address)
  } catch {
    // Not every percent sign in a file name is an escape.
    return address
  }
}

function fileAt(address: string): Target | undefined {
  const [, marked, colon, parenthesis] = lineMark.exec(address) ?? []
  if (marked && !scheme.test(marked) && !isHost(marked)) return { path: marked, line: Number(colon ?? parenthesis) }
  if (scheme.test(address) || !address || isHost(address)) return
  return { path: address }
}

/** Where a link the author wrote leads. Anything that is neither a web page nor a file stays text. */
export function linkTarget(address: string): Target | undefined {
  if (isWeb(address)) return { url: address }
  const cut = address.indexOf('#')
  const line = lineFragment.exec(address.slice(cut + 1))?.[1]
  // Codex writes what it saw in its sandbox as `sandbox:/path`.
  const plain = (cut < 0 ? address : address.slice(0, cut)).replace(/^(file:\/\/(?=\/)|sandbox:(?=\/(?!\/)))/i, '')
  const file = fileAt(decoded(plain))
  if (!file || !('path' in file)) return
  return cut >= 0 && line ? { path: file.path, line: Number(line) } : file
}

/** Code is a file only when it says a line, or has both a folder and an extension. Commands have spaces. */
export function codeTarget(code: string): Target | undefined {
  if (isWeb(code) || /\s/.test(code)) return
  const file = fileAt(code)
  if (!file || !('path' in file)) return
  return file.line || /[\\/][^\\/]*\.[a-z\d]+$/i.test(file.path) ? file : undefined
}

/** Nothing can be pressed when nobody opens it. The address is never put where the browser would follow it. */
export function link(target: Target | undefined, context: RowContext | undefined, className = 'detail-link') {
  if (!target || !('url' in target ? context?.actions?.openUrl : context?.actions?.openFile)) return element('span', '')
  const node = element('a', className)
  const address = 'url' in target ? target.url : target.path + (target.line ? ':' + target.line : '')
  node.tabIndex = 0
  node.setAttribute('role', 'link')
  node.title = address
  async function open() {
    const actions = context?.actions
    try {
      if ('url' in target!) await actions?.openUrl?.(target.url)
      else await actions?.openFile?.(target!.path, target!.line)
      node.title = address
      delete node.dataset.failed
    } catch (error) {
      node.title = '没打开 · ' + (error instanceof Error ? error.message : String(error))
      node.dataset.failed = ''
    }
  }
  let pressed = { x: 0, y: 0 }
  node.onpointerdown = ({ clientX, clientY }) => { pressed = { x: clientX, y: clientY } }
  node.onclick = ({ clientX, clientY, detail }) => {
    // A drag that ends on the link selects its text. A click without a pointer has no place.
    const isDrag = detail > 0 && Math.hypot(clientX - pressed.x, clientY - pressed.y) > dragDistance
    if (!isDrag) void open()
  }
  node.onkeydown = (event) => { if (event.key === 'Enter' && !event.isComposing) void open() }
  return node
}
