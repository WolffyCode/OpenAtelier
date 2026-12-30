import { element } from '../../elements.ts'
import { icon, type IconName } from '../../icons.ts'

/** Append to existing text nodes so browser selection offsets in the prefix stay intact. */
export function setText(node: Text, value: string) {
  if (node.data === value) return
  if (value.startsWith(node.data)) node.appendData(value.slice(node.length))
  else node.data = value
}

export function fold(glyph: IconName, draw: (body: HTMLElement) => void) {
  const title = document.createTextNode('')
  const preview = document.createTextNode('')
  const toggle = element('button', 'detail-toggle', icon(glyph, 14), title, element('span', 'detail-preview', preview))
  toggle.type = 'button'
  const node = element('div', 'detail-row', toggle)
  let body: HTMLElement | undefined
  function show(open: boolean) {
    toggle.setAttribute('aria-expanded', String(open))
    if (open && !body) {
      body = element('div', 'detail-body')
      node.append(body)
    }
    if (body) {
      body.hidden = !open
      if (open) draw(body)
    }
  }
  toggle.onclick = () => show(!body || !!body.hidden)
  function update(label: string, text: string, empty = false) {
    setText(title, label)
    const brief = text.slice(0, 256).split(/[\r\n]/, 1)[0]
    setText(preview, brief ? ' · ' + brief : '')
    toggle.disabled = empty
    show(!!body && !body.hidden && !empty)
  }
  return { node, update }
}
