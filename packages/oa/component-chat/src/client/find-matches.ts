/** Where a text stands in a transcript, and the marks the browser paints over it without changing the document. */
import './find-marks.css'

/** Elements whose text reads as one line, whatever is bold, linked or colored in it. */
const BLOCKS = 'p, li, h1, h2, h3, h4, h5, h6, td, th, pre, blockquote, summary, button, div'
/** What stands in a transcript without being part of the conversation: times, the loading of history, the running line. */
const OUTSIDE = '[data-clock], [data-chat-history], [data-chat-running], [aria-hidden="true"], [hidden]:not([hidden="until-found"]), svg, style, script'

/**
 * A place the words stand in. It does not follow the document, and is found anew when the transcript changes: a browser
 * moves every live range at each removal of a node, which takes seconds with tens of thousands of matches.
 */
export interface Match extends StaticRange {
  readonly startContainer: Text
  readonly endContainer: Text
}

/** One text node and where it starts in the text of its block. */
interface Piece { readonly node: Text; readonly start: number }

/** Lower case, unless that changes the length and with it every place in the text. */
function folded(text: string): string {
  const lower = text.toLowerCase()
  return lower.length === text.length ? lower : text
}

/** Add the places of a text in one block. */
function collect(pieces: readonly Piece[], words: string, matches: Match[]): void {
  const text = folded(pieces.map(piece => piece.node.data).join(''))
  // Matches come in order, so each is looked for from where the one before ended: a long code block has a node per token.
  let index = 0
  const pieceAt = (place: number): Piece | undefined => {
    while ((pieces[index + 1]?.start ?? Infinity) <= place) index += 1
    return pieces[index]
  }
  for (let at = text.indexOf(words); at !== -1; at = text.indexOf(words, at + words.length)) {
    const end = at + words.length
    const first = pieceAt(at)
    const last = pieceAt(end - 1)
    if (first === undefined || last === undefined) continue
    matches.push(new StaticRange({
      startContainer: first.node, startOffset: at - first.start, endContainer: last.node, endOffset: end - last.start,
    }) as Match)
  }
}

/**
 * Find a text, without regard to case, also in what is folded away.
 * @param root - the transcript.
 * @param query - what to find.
 * @returns every place it stands in, from the top.
 */
export function findMatches(root: Element, query: string): Match[] {
  const words = folded(query)
  if (words.trim() === '') return []
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, node =>
    node instanceof Element && node.matches(OUTSIDE) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT)
  const matches: Match[] = []
  let block: Element | null = null
  let pieces: Piece[] = []
  let length = 0
  while (walker.nextNode() !== null) {
    const node = walker.currentNode
    if (!(node instanceof Text)) continue
    const owner = node.parentElement?.closest(BLOCKS) ?? null
    if (owner !== block) {
      collect(pieces, words, matches)
      block = owner
      pieces = []
      length = 0
    }
    pieces.push({ node, start: length })
    length += node.data.length
  }
  collect(pieces, words, matches)
  return matches
}

/** Names of the marks in the stylesheet. The browser keeps one set of each for the whole page. */
const MARKS = { every: 'oa-chat-find', current: 'oa-chat-find-current' } as const

function markOf(name: string, priority: number): Highlight {
  const known = CSS.highlights.get(name)
  if (known !== undefined) return known
  const mark = new Highlight()
  mark.priority = priority
  CSS.highlights.set(name, mark)
  return mark
}

/**
 * Mark matches. Other cards may have marks of their own at the same time.
 * @param matches - every place to mark.
 * @param current - the one the reader is at.
 * @returns takes these marks away again.
 */
export function markMatches(matches: readonly Match[], current: Match | undefined): () => void {
  const every = markOf(MARKS.every, 0)
  const only = markOf(MARKS.current, 1)
  for (const match of matches) every.add(match)
  if (current !== undefined) only.add(current)
  return () => {
    for (const match of matches) every.delete(match)
    if (current !== undefined) only.delete(current)
  }
}

/**
 * Tell what folds the match away to open, as the browser's own find does. The transcript also stops following its end.
 * @param match - where the reader goes.
 */
export function revealMatch(match: Match): void {
  match.startContainer.parentElement?.dispatchEvent(new Event('beforematch', { bubbles: true }))
}

/** The nearest element that scrolls a part of a transcript, within the card's content. */
function scrollerOf(part: Element | null, body: Element): HTMLElement | undefined {
  for (let element = part; element instanceof HTMLElement && element !== body; element = element.parentElement) {
    if (element.scrollHeight > element.clientHeight && /auto|scroll/u.test(getComputedStyle(element).overflowY)) return element
  }
  return undefined
}

/** Where a match is on screen. Its text may have become shorter since it was found. */
function placeOf({ startContainer, startOffset, endContainer, endOffset }: Match): DOMRect {
  const range = document.createRange()
  range.setStart(startContainer, Math.min(startOffset, startContainer.length))
  range.setEnd(endContainer, Math.min(endOffset, endContainer.length))
  return range.getBoundingClientRect()
}

/**
 * Tell whether a match has a place on screen. One that was folded away has none until its text is drawn.
 * @param match - the match.
 * @returns whether it can be scrolled to.
 */
export function hasPlace(match: Match): boolean {
  return placeOf(match).height > 0
}

/** Room over the message input for the control that goes to the end, and for the fade a narrow card has there. */
const END_CONTROL_HEIGHT = 52

/**
 * Bring a match to the middle of what is in sight between the search bar and the message input. A match in a part that
 * scrolls by itself, such as the output of a command, is brought into the middle of that part first.
 * @param match - where the reader goes.
 * @param body - the card's content around the transcript.
 * @param bar - the search bar.
 */
export function centerMatch(match: Match, body: Element, bar: Element): void {
  let scroller = scrollerOf(match.startContainer.parentElement, body)
  while (scroller !== undefined) {
    const around = scrollerOf(scroller.parentElement, body)
    const frame = scroller.getBoundingClientRect()
    // The canvas draws the card at its zoom, and scrolling counts without it.
    const zoom = frame.height / scroller.offsetHeight
    let { top, bottom } = frame
    if (around === undefined) {
      top = bar.getBoundingClientRect().bottom
      const input = body.querySelector('[data-composer-seat]')?.getBoundingClientRect().top ?? frame.bottom
      bottom = Math.max(top, input - END_CONTROL_HEIGHT * zoom)
    }
    const place = placeOf(match)
    scroller.scrollTop += (place.top + place.height / 2 - (top + bottom) / 2) / zoom
    scroller = around
  }
}

/** Where a match ends on screen; one folded away is where its fold is. */
function bottomOf(match: Match): number {
  let folded: Element | undefined
  for (let fold = match.startContainer.parentElement?.closest('[hidden]'); fold; fold = fold.parentElement?.closest('[hidden]')) folded = fold
  return (folded?.getBoundingClientRect() ?? placeOf(match)).bottom
}

/** Tell whether a match stands before another one in the document. */
function startsBefore(match: Match, other: Match): boolean {
  if (match.startContainer === other.startContainer) return match.startOffset < other.startOffset
  return (match.startContainer.compareDocumentPosition(other.startContainer) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
}

/**
 * Choose the match a new search starts at, as browsers do: the first from the one the reader is at, or else from the top
 * of what is in sight, and the first of all when there is none below.
 * @param matches - every match, from the top.
 * @param from - the match the reader is at.
 * @param transcript - the messages.
 * @param body - the card's content around them.
 * @returns the index of the match.
 */
export function startingMatch(matches: readonly Match[], from: Match | undefined, transcript: Element, body: Element): number {
  const top = (scrollerOf(transcript, body) ?? body).getBoundingClientRect().top
  const isBefore = (match: Match): boolean => from?.startContainer.isConnected ? startsBefore(match, from) : bottomOf(match) <= top
  let [low, high] = [0, matches.length]
  while (low < high) {
    const middle = Math.floor((low + high) / 2)
    const match = matches[middle]
    if (match !== undefined && isBefore(match)) low = middle + 1
    else high = middle
  }
  return low === matches.length ? 0 : low
}

/** Set on a transcript that leaves room above its first message; the stylesheet has the room. */
const ROOM = 'data-oa-chat-find-room'

/**
 * Leave room for the search bar above the first message. What the reader is at stays in place, except at the very top,
 * where the first message comes down from under the bar.
 * @param transcript - the messages.
 * @param body - the card's content around them.
 * @returns takes the room away again.
 */
export function makeRoom(transcript: HTMLElement, body: Element): () => void {
  const change = (hasRoom: boolean): void => {
    const scroller = scrollerOf(transcript, body)
    const before = transcript.offsetHeight
    const place = scroller?.scrollTop ?? 0
    transcript.toggleAttribute(ROOM, hasRoom)
    // From where it was: at the end, the browser has moved it already.
    if (scroller !== undefined && place > 0) scroller.scrollTop = place + transcript.offsetHeight - before
  }
  change(true)
  return () => { change(false) }
}
