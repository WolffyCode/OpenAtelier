import { button, element } from '../../elements.ts'
import { textBox } from '../code-box.ts'
import { link, linkTarget } from './links.ts'
import type { RowContext } from './types.ts'

const listed = 20

/** Absent fields are omitted. Empty strings, zero, and a reported null are different results. */
export function fields(context: RowContext) {
  const kept = new Map<string, { node: HTMLElement; update(text: string, empty?: string): void }>()
  const parts = new Map<string, { value: unknown; node: HTMLElement }>()
  let index = 0
  let parent: HTMLElement
  function begin(container: HTMLElement) {
    parent = container
    index = 0
  }
  function place(node: HTMLElement) {
    const at = parent.children.item(index++)
    if (at !== node) parent.insertBefore(node, at)
  }
  function field(label: string, value: unknown, empty = '空内容', block = false) {
    if (value === undefined) return
    let row = kept.get(label)
    if (!row) {
      if (block) row = textBox(label)
      else {
        const content = element('span', '')
        const node = element('div', 'detail-field', element('span', 'detail-key', label), content)
        row = { node, update(text, note) { content.textContent = text || note || '' } }
      }
      kept.set(label, row)
    }
    const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2)
    row.update(text, empty)
    place(row.node)
  }
  function block(label: string, value: unknown, empty?: string) {
    field(label, value, empty, true)
  }
  /** Built again only when what it shows is another object or text, so an open part of it stays open otherwise. */
  function part(label: string, value: unknown, make: () => HTMLElement) {
    let row = parts.get(label)
    if (row?.value !== value) {
      row = { value, node: make() }
      parts.set(label, row)
    }
    place(row!.node)
  }
  function path(label: string, file: string, line?: number) {
    part(label, file + ':' + line, () => {
      const target = linkTarget(file)
      const node = link(target && 'path' in target && line ? { ...target, line } : target, context)
      node.append(file)
      return element('div', 'detail-field', element('span', 'detail-key', label), node)
    })
  }
  /** Files or pages, one a line. */
  function list(label: string, items: readonly { text: string; address: string }[]) {
    if (!items.length) return
    part(label, JSON.stringify(items), () => {
      const rows = (some: typeof items) => some.map(({ text, address }) => {
        const node = link(linkTarget(address), context)
        node.append(text)
        return element('div', '', node)
      })
      const body = element('div', 'detail-list', ...rows(items.slice(0, listed)))
      const rest = items.length - listed
      if (rest > 0) {
        const more = button(`展开其余 ${rest} 个`, 'code-rest', () => more.replaceWith(...rows(items.slice(listed))))
        body.append(more)
      }
      return element('div', 'detail-field', element('span', 'detail-key', label), body)
    })
  }
  function end() {
    while (parent.childElementCount > index) parent.lastElementChild!.remove()
  }
  return { begin, field, block, part, path, list, end }
}
export type Fields = ReturnType<typeof fields>
