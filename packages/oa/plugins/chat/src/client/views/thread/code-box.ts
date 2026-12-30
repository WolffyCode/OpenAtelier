import { button, element } from '../elements.ts'
import { copyText } from './details/copy.ts'
import { setText } from './details/fold.ts'

/** The mark distinguishes added and removed lines without relying on color. */
export interface CodeLine { kind: string; text: string; mark?: string }

const shownLines = 16
const fewestHidden = 5
const shownCharacters = 2000

/** Fold long output only on screen. Patching the line nodes in place keeps selection and scrolling local. */
function panel(title: string, source: () => string) {
  const heading = element('span', '', title)
  heading.title = title
  const body = element('div', 'code-lines')
  const wrap = button('自动换行', 'detail-wrap', () => {
    wrap.setAttribute('aria-pressed', String(body.classList.toggle('detail-wrapped')))
  }, 'wrap-text', 15)
  wrap.setAttribute('aria-pressed', 'false')
  const node = element('div', 'code-box', element('div', 'code-head', heading, wrap, copyText(source)),
    element('div', 'code-scroll', body))
  let expanded = false
  let lines: readonly CodeLine[] = []
  const more = button('展开全部', 'code-rest', () => {
    expanded = !expanded
    render()
    more.focus({ preventScroll: true })
  })

  function render() {
    const hidden = lines.length - shownLines
    const long = hidden >= fewestHidden
    const cut = long || lines.some(line => line.text.length > shownCharacters)
    const limit = expanded ? Infinity : shownCharacters
    const half = shownLines / 2
    let at = 0
    function rest(label: string) {
      more.textContent = more.title = label
      more.setAttribute('aria-label', label)
      const here = body.children.item(at++)
      if (here !== more) body.insertBefore(more, here)
    }

    if (more.parentNode && (!cut || expanded || !long)) more.remove()
    for (let i = 0; i < lines.length; i++) {
      if (long && !expanded && i === half) {
        rest('展开其余 ' + hidden + ' 行')
        i += hidden
      }
      const { kind, text, mark } = lines[i]!
      let line = body.children.item(at++)
      if (!line || line === more || line.className !== kind || (line.firstElementChild?.textContent || '') !== (mark || '')) {
        const fresh = element('div', kind)
        if (mark) fresh.append(element('u', '', mark))
        fresh.append(document.createTextNode(''))
        if (line && line !== more) line.replaceWith(fresh)
        else body.insertBefore(fresh, line)
        line = fresh
      }
      setText(line.lastChild as Text, text.length > limit ? text.slice(0, limit) + '…' : text)
    }
    if (cut && (expanded || !long)) rest(expanded ? '收起' : '展开全部')
    while (body.childElementCount > at) body.lastElementChild!.remove()
  }
  function update(next: readonly CodeLine[]) {
    lines = next
    render()
  }
  return { node, update }
}

/** The public diff view and the composer of a streaming tool use the same code surface. */
export function codeBox(title: string, lines: readonly CodeLine[], source: string) {
  const box = panel(title, () => source)
  box.update(lines)
  return box.node
}

export function textBox(title: string) {
  let source: string | undefined
  const box = panel(title, () => source ?? '')
  function update(text: string, empty = '') {
    if (source === text) return
    source = text
    box.update(text ? text.split(/\r?\n/).map(text => ({ kind: '', text })) : [{ kind: 'note', text: empty }])
  }
  return { node: box.node, update }
}
