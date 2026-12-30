import { element } from '../../elements.ts'
import { copyText } from './copy.ts'

/** A selection with no heading is a list of selected cells, not a new table with an invented header. */
export function tableText(table: Element, read: (node: Element) => string) {
  const head = [...table.querySelectorAll('thead th')]
  const rows = [...table.querySelectorAll('tr')]
  if (!head.length || rows.some(row => row.children.length > head.length)) {
    return [...table.querySelectorAll('th, td')].map(read).join('\n')
  }
  const format = (cells: string[]) => '| ' + cells.join(' | ') + ' |'
  const lines = rows.map(row => format([...row.children].map(cell =>
    read(cell).replaceAll('|', '\\|').replace(/ *\n/g, '<br>'))))
  lines.splice(1, 0, format(head.map((cell) => {
    switch (cell.getAttribute('data-align')) {
      case 'right': return '---:'
      case 'center': return ':---:'
      case 'left': return ':---'
      default: return '---'
    }
  })))
  return lines.join('\n')
}

export function tableView(table: HTMLElement, read: (node: Element) => string) {
  const copy = copyText(() => tableText(table, read), '复制表格')
  return element('div', 'detail-table', element('div', 'detail-grid', table), copy)
}
