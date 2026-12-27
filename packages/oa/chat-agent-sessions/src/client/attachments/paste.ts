/** Adapted from Paseo's web clipboard rules for the Joplin table plugin. See packages/oa/NOTICE. */
import { tables } from '@joplin/turndown-plugin-gfm'
import TurndownService from 'turndown'

const recognized = 'data-paseo-markdown-recognized-link'
const converter = new TurndownService({ bulletListMarker: '-', codeBlockStyle: 'fenced' })
converter.use(tables)
converter.addRule('tableCell', {
  filter: ['td', 'th'],
  replacement(content, node) {
    const prefix = node.previousElementSibling ? ' ' : '| '
    const cell = content.trim().replace(/\|/gu, '\\|').replace(/ *\n/gu, '<br>')
    return `${prefix}${cell} |`
  },
})
// Joplin would insert an empty header and drop the caption of a table with no rows.
converter.addRule('tableWithoutHeader', {
  filter(node) {
    if (node.nodeName !== 'TABLE') return false
    const row = (node as HTMLTableElement).rows[0]
    if (!row) return true
    return row.parentElement?.tagName !== 'THEAD' && Array.from(row.cells).some(cell => cell.tagName !== 'TH')
  },
  replacement(_content, node) {
    const table = node as HTMLTableElement
    const body = table.rows.length ? table.outerHTML : converter.turndown(table.caption ?? '')
    return body ? `\n\n${body}\n\n` : ''
  },
})
converter.addRule('recognizedLink', {
  filter: node => node.tagName === 'A' && node.hasAttribute(recognized) && !/^https?:\/\//iu.test(node.getAttribute('href') ?? ''),
  replacement: content => content,
})
converter.addRule('strikethrough', {
  filter: ['s', 'del'],
  replacement: content => `~~${content}~~`,
})

function normalizedDestination(value: string): string {
  if (!URL.canParse(value)) return value
  return new URL(value).href
}

/**
 * Keep the clipboard's plain representation when it already includes every destination.
 * @param plain - Original text, including any Markdown from a copy action.
 * @param html - Optional rich clipboard data, parsed in a detached document.
 * @returns Text for one editor insertion. Empty conversions leave the original text intact.
 */
export function pastedText(plain: string, html: string): string {
  if (!html) return plain
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const links = Array.from(doc.querySelectorAll('a[href]'), node => node.getAttribute('href') ?? '')
  if (links.every(link => plain.includes(link))) return plain

  // A browser may encode international host names and paths in the HTML version of a copied link.
  const destinations = new Set<string>()
  for (const match of plain.matchAll(/\]\((?:<([^>]+)>|([^\s)]+))/gu)) {
    const destination = match[1] ?? match[2]
    if (destination) destinations.add(normalizedDestination(destination))
  }
  if (links.every(link => plain.includes(link) || destinations.has(normalizedDestination(link)))) return plain
  return converter.turndown(doc.body) || plain
}
