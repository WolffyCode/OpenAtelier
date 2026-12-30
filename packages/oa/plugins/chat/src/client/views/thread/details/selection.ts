import { tableText } from './table.ts'

function marker(item: Element) {
  const list = item.parentElement
  if (list?.localName !== 'ol') return '- '
  return Number(list.getAttribute('start') ?? 1) + [...list.children].indexOf(item) + '. '
}

/** Only traverse the selected fragment. Exclude controls and keep the boundaries between text blocks. */
export function semanticText(root: Node): string {
  if (root instanceof Text) return root.data
  if (root instanceof Element) {
    if (root.matches('.actions,.code-head,.code-rest,.detail-copy,.detail-wrap')) return ''
    if (root.localName === 'table') return tableText(root, semanticText)
    if (root.matches('.code-lines')) {
      return [...root.children].filter(child => child.localName === 'div').map(semanticText).join('\n')
    }
    if (root.matches('.detail-image')) return root.getAttribute('data-source') ?? ''
  }
  const text = [...root.childNodes].map(semanticText).join('')
  if (!(root instanceof Element)) return text
  switch (root.localName) {
    case 'strong': return '**' + text + '**'
    case 'em': return '_' + text + '_'
    case 's': return '~~' + text + '~~'
    case 'code': return '`' + text + '`'
    case 'br': return '\n'
    case 'li': return marker(root) + text.trimEnd().replaceAll('\n', '\n  ') + '\n'
    case 'ul': case 'ol': return (root.parentElement?.localName === 'li' ? '\n' : '') + text.trimEnd() + '\n\n'
    case 'blockquote': return text.trimEnd().replace(/^/gm, '> ') + '\n\n'
    case 'p': return text + '\n\n'
    default:
      if (/^h[1-6]$/.test(root.localName)) return '#'.repeat(Number(root.localName[1])) + ' ' + text + '\n\n'
      return root.matches('.block,.detail-table,.markdown') ? text.trimEnd() + '\n\n' : text
  }
}

export function copySelection(event: ClipboardEvent) {
  const selection = getSelection()
  const target = event.currentTarget
  if (!(target instanceof HTMLElement) || !event.clipboardData || !selection || selection.rangeCount !== 1 || selection.isCollapsed) return
  const root = target.getRootNode()
  const original = root instanceof ShadowRoot && selection.getComposedRanges
    ? selection.getComposedRanges({ shadowRoots: [root] })[0] : selection.getRangeAt(0)
  if (!original || original.startContainer.getRootNode() !== root || original.endContainer.getRootNode() !== root) return
  const range = document.createRange()
  range.setStart(original.startContainer, original.startOffset)
  range.setEnd(original.endContainer, original.endOffset)
  let content: Node = range.cloneContents()
  const common = range.commonAncestorContainer
  const parent = common instanceof Element ? common : common.parentElement
  const table = parent?.closest('table')
  if (table && !parent?.closest('td,th')) {
    for (let node = parent; node; node = node.parentElement) {
      const wrapper = node.cloneNode(false)
      wrapper.appendChild(content)
      content = wrapper
      if (node === table) break
    }
  }
  const result = semanticText(content).replace(/\n+$/, '')
  if (!result) return
  event.clipboardData.setData('text/plain', result)
  event.preventDefault()
}
