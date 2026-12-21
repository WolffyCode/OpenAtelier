/** What the user selected in a file drawn as plain lines, read from the page itself. */
import type { SourceExcerpt } from '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/client'

/** Drawings whose text is the file's own, line by line. A rendered page has no line numbers to go by. */
const SOURCE = '[data-code-preview] code, [data-textpreview-plain]'

function newlinesIn(text: string): number {
  return text.split('\n').length - 1
}

/**
 * Read the lines the page's selection touches when all of it lies in the source of one file.
 * @param section - the file tab's body.
 * @returns the selected lines, or null when there is none here.
 */
export function selectionIn(section: HTMLElement): SourceExcerpt | null {
  const selection = section.ownerDocument.getSelection()
  if (selection === null || selection.rangeCount === 0 || selection.isCollapsed) return null
  const range = selection.getRangeAt(0)
  const source = [...section.querySelectorAll(SOURCE)].find(element => element.contains(range.commonAncestorContainer))
  if (source === undefined) return null
  // A selection made by whole lines ends at the start of the next one.
  const selected = range.toString().replace(/\n$/u, '')
  if (selected.trim() === '') return null
  const before = section.ownerDocument.createRange()
  before.setStart(source, 0)
  before.setEnd(range.startContainer, range.startOffset)
  const firstLine = newlinesIn(before.toString()) + 1
  const lastLine = firstLine + newlinesIn(selected)
  // Half a line of code says little, so the lines go whole.
  const text = source.textContent.split('\n').slice(firstLine - 1, lastLine).join('\n')
  return { text, firstLine, lastLine }
}
