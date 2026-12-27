/** Adapted from Paseo's web clipboard rules. See packages/oa/NOTICE. */
import { tables } from 'turndown-plugin-gfm'
import TurndownService from 'turndown'

const converter = new TurndownService({ bulletListMarker: '-', codeBlockStyle: 'fenced' })
converter.use(tables)
converter.addRule('rowlessTable', {
  filter: node => node.nodeName === 'TABLE' && (node as HTMLTableElement).rows.length === 0,
  replacement: content => content ? `\n\n${content}\n\n` : '',
})
converter.addRule('tableCell', {
  filter: ['th', 'td'],
  replacement(content, node) {
    const prefix = node.previousElementSibling ? ' ' : '| '
    const cell = content.trim().replace(/\|/gu, '\\|').replace(/ *\n/gu, '<br>')
    return `${prefix}${cell} |`
  },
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
  try {
    return linkedText(plain, html)
  } catch (error) {
    const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined
    console.warn('clipboard conversion', typeof code === 'number' || typeof code === 'string' ? code : undefined)
    return plain
  }
}

function linkedText(plain: string, html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const links = Array.from(doc.querySelectorAll('a[href]'))
  if (links.every(link => plain.includes(link.getAttribute('href') ?? ''))) return plain

  // A browser may encode international host names and paths in the HTML version of a copied link.
  const destinations = new Set<string>()
  for (const match of plain.matchAll(/\]\((?:<([^>]+)>|([^\s)]+))/gu)) {
    const destination = match[1] ?? match[2]
    if (destination) destinations.add(normalizedDestination(destination))
  }
  const complete = links.every((link) => {
    const href = link.getAttribute('href') ?? ''
    const target = normalizedDestination(href)
    if (plain.includes(href) || destinations.has(target)) return true
    const label = link.textContent.trim()
    if (!label || !plain.includes(label)) return false
    return ['', 'http://', 'https://', 'mailto:'].some(prefix => normalizedDestination(prefix + label) === target)
  })
  if (complete) return plain
  return converter.turndown(doc.body) || plain
}
