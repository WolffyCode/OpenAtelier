import type { ReadingPosition } from '@openatelier/contracts-backend'

type Words = NonNullable<ReadingPosition['words']>

/** The first of these, in order, that reaches below this height of the window. */
export function firstBelow<T extends Element>(elements: ArrayLike<T>, height: number): T | undefined {
  return elements[firstIndex(elements.length, index => elements[index]!.getBoundingClientRect().bottom > height)]
}

/** The first index that passes, where all after it pass too. The count if none does. */
function firstIndex(count: number, passes: (index: number) => boolean) {
  let index = 0
  let end = count
  while (index < end) {
    const middle = (index + end) >> 1
    if (passes(middle)) end = middle
    else index = middle + 1
  }
  return index
}

/** The paragraphs, lists, tables and code of a message. A row of another kind has none. */
function blocksOf(row: Element): ArrayLike<Element> {
  const body = [...row.children].find(({ className }) => className === 'markdown' || className === 'bubble')
  if (!body) return []
  return body.className === 'markdown' ? body.children : [body]
}

function textsOf(block: Element) {
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT)
  const texts: Text[] = []
  while (walker.nextNode()) texts.push(walker.currentNode as Text)
  return texts
}

/** The line that this character is drawn in. A line break can have no box, and then counts to what follows it. */
function lineOf(texts: readonly Text[], char: number) {
  let start = char
  for (const text of texts) {
    for (; start < text.length; start++) {
      const range = document.createRange()
      range.setStart(text, start)
      range.setEnd(text, start + 1)
      const [line] = range.getClientRects()
      if (line) return line
    }
    start -= text.length
  }
}

/** @returns The first words of this row below a height of the window, unless it has none there. */
export function wordsBelow(row: Element, height: number): Words | undefined {
  const blocks = blocksOf(row)
  const found = firstBelow(blocks, height)
  if (!found) return
  const texts = textsOf(found)
  const count = texts.reduce((sum, text) => sum + text.length, 0)
  const char = firstIndex(count, (index) => {
    const line = lineOf(texts, index)
    return !line || line.bottom > height
  })
  return { block: Array.prototype.indexOf.call(blocks, found), char }
}

/** @returns Where the line with these words begins in the window, however the text is broken into lines now. */
export function topOfWords(row: Element, { block, char }: Words) {
  const found = blocksOf(row)[block]
  if (!found) return
  return (lineOf(textsOf(found), char) ?? found.getBoundingClientRect()).top
}
