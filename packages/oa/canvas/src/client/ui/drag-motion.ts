/**
 * The motion of moving a card into another as tabs and of dragging a tab off its card (K5, 卡片实现规格 11, S5 动画一、
 * 二): the times, the chip's sizes and the animations themselves. The sizes are screen pixels, the same at any zoom;
 * with reduced motion every animation ends at once, as the camera's do (S3 2.10).
 * @module
 */

/** The easing of every drag animation (`--ease`). */
export const DRAG_EASE = 'cubic-bezier(.2, 0, 0, 1)'

/** How long each part takes, in milliseconds (卡片实现规格 11.1). */
export const DRAG_MS = {
  /** A card shrinks to its chip, or grows back. */
  shrink: 180,
  /** The chip flies into the header it merges into. */
  fly: 160,
  /** A tab that arrives opens to its width… */
  tabIn: 200,
  /** …starting this long after the release… */
  tabInDelay: 110,
  /** …each next one this much later. */
  tabStagger: 30,
  /** The merge tint of the header merged into fades, after {@link DRAG_MS.tabInDelay}. */
  tint: 220,
  /** The ghost at the place the card left fades. */
  ghost: 180,
  /** A cancelled move flies back. */
  back: 220,
  /** A tab dragged out leaves its strip. */
  collapse: 180,
  /** The chip a tab is dragged out as opens into a card. */
  expand: 180,
} as const

/** The chip a card shrinks to over a header, grabbed 28 from its left and halfway down (卡片实现规格 11.1). */
export const MERGE_CHIP = { width: 196, height: 36, grabX: 28 } as const
/** The chip as it lands in the header it merges into. */
const LANDING_CHIP = { width: 150, height: 26 } as const
/** The chip a tab put back flies home as, and how faint it ends. */
const RETURNING_CHIP = { width: 140, height: 26, opacity: 0.2 } as const
/** A tab put back opens again in its strip once the flight home is this far through (132 of 220). */
const RETURN_OPENS_AT = 0.6
/** The landing chip fades over the last quarter of its flight. */
const LANDING_FADES_FROM = 0.75

/** A box in viewport pixels. */
export interface ScreenBox {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

/**
 * A card drawn on the page, found by its id.
 * @param root - where to look.
 * @param cardId - the card.
 * @returns its element; undefined while it is not drawn.
 */
export function cardElementIn(root: ParentNode, cardId: string): HTMLElement | undefined {
  return [...root.querySelectorAll<HTMLElement>('[data-oa-card]')].find(element => element.dataset.oaCard === cardId)
}

/**
 * A tab drawn in a card's strip, found by its id.
 * @param card - the card.
 * @param tabId - the tab.
 * @returns its element; undefined while it is not drawn.
 */
export function tabElementIn(card: ParentNode, tabId: string): HTMLElement | undefined {
  return [...card.querySelectorAll<HTMLElement>('[role="tab"]')].find(element => element.dataset.tab === tabId)
}

/**
 * Whether the user asked for less motion.
 * @param view - the window.
 * @returns whether animations should end at once.
 */
export function isMotionReduced(view: Window | null): boolean {
  // A window that cannot say (a test page without media queries) gets no animation.
  if (typeof view?.matchMedia !== 'function') return true
  return view.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/**
 * The box of an element in viewport pixels.
 * @param element - the element.
 * @returns its box.
 */
export function screenBoxOf(element: Element): ScreenBox {
  const box = element.getBoundingClientRect()
  return { left: box.left, top: box.top, width: box.width, height: box.height }
}

/** The marks by which the canvas finds its parts. */
const CANVAS_MARK_PREFIX = 'data-oa-'

/**
 * Makes a copied element only a picture of the one it copies. Nothing that finds the canvas's parts by their marks may
 * find it, and no id may be in the page twice. A copied radio button that keeps its group's name would take the checked
 * state from the one it copies.
 * @param part - an element of the copy.
 */
function keepOnlyThePicture(part: Element): void {
  for (const name of part.getAttributeNames()) if (name.startsWith(CANVAS_MARK_PREFIX)) part.removeAttribute(name)
  part.removeAttribute('id')
  part.removeAttribute('name')
}

/** A copy flying over everything, and the transform that draws it over a box on the screen. */
interface Flight {
  readonly copy: HTMLElement
  /** The transform that puts the copy over a box on the screen, from the box it started over. */
  readonly over: (box: ScreenBox) => string
}

/**
 * A copy of an element over everything, at the same place on the screen, for a flight that outlives the element. It is
 * laid out at the element's own size, once, and drawn over the boxes it flies through by a transform alone: a flight
 * that changed its size would lay its content out again each frame, and a copy laid out at its size on the screen (a
 * card zoomed out) would draw its content differently from the first frame on.
 * @param element - the element.
 * @returns the copy, already in the page, and how to put it over a box; remove it when its flight ends.
 */
function flyingCopyOf(element: HTMLElement): Flight {
  const from = screenBoxOf(element)
  const width = element.offsetWidth === 0 ? from.width : element.offsetWidth
  const height = element.offsetHeight === 0 ? from.height : element.offsetHeight
  const over = (box: ScreenBox): string => `translate(${String(box.left - from.left)}px, ${String(box.top - from.top)}px) `
    + `scale(${String(box.width / width)}, ${String(box.height / height)})`
  const copy = element.cloneNode(true) as HTMLElement
  for (const part of [copy, ...copy.querySelectorAll('*')]) keepOnlyThePicture(part)
  Object.assign(copy.style, {
    position: 'fixed', left: `${String(from.left)}px`, top: `${String(from.top)}px`, width: `${String(width)}px`,
    height: `${String(height)}px`, margin: '0', translate: 'none', scale: 'none', transformOrigin: '0 0', transform: over(from),
    zIndex: '2147483647', pointerEvents: 'none',
  })
  element.ownerDocument.body.append(copy)
  return { copy, over }
}

/**
 * What a copy shows fades out over the first part of a flight that stretches it out of shape, so only its box is seen
 * stretched (a chip growing back into a card, a card shrinking into a chip).
 * @param copy - the copy.
 * @param duration - the flight's length.
 */
function fadeContentOf(copy: HTMLElement, duration: number): void {
  for (const part of copy.children) {
    part.animate([{ opacity: 1 }, { opacity: 0, offset: CONTENT_FADES_BY }, { opacity: 0 }], { duration, easing: DRAG_EASE, fill: 'forwards' })
  }
}

/** A stretched copy's content is gone by this far through its flight. */
const CONTENT_FADES_BY = 0.4

/**
 * The chip flies to the insertion line of the header it merges into, shrinking and fading over its last quarter.
 * @param chip - the chip.
 * @param line - where the tabs go: the insertion line's box.
 */
export function landChip(chip: HTMLElement, line: ScreenBox): void {
  if (isMotionReduced(chip.ownerDocument.defaultView)) return
  const { copy, over } = flyingCopyOf(chip)
  const from = screenBoxOf(chip)
  const landed = over({ left: line.left, top: line.top + (line.height - LANDING_CHIP.height) / 2, ...LANDING_CHIP })
  copy.animate([
    { transform: over(from), opacity: 1 },
    { transform: landed, opacity: 1, offset: LANDING_FADES_FROM },
    { transform: landed, opacity: 0 },
  ], { duration: DRAG_MS.fly, easing: DRAG_EASE, fill: 'forwards' }).onfinish = () => { copy.remove() }
}

/**
 * A chip grows back into the card it stands for: over a header it is no longer over, or after a cancel.
 * @param chip - the chip.
 * @param card - where the card is drawn now, in viewport pixels.
 * @param duration - how long it takes.
 */
export function growChipInto(chip: HTMLElement, card: ScreenBox, duration: number): void {
  if (isMotionReduced(chip.ownerDocument.defaultView)) return
  const { copy, over } = flyingCopyOf(chip)
  copy.animate([
    { transform: over(screenBoxOf(chip)), opacity: 1 },
    { transform: over(card), opacity: 0 },
  ], { duration, easing: DRAG_EASE, fill: 'forwards' }).onfinish = () => { copy.remove() }
  fadeContentOf(copy, duration)
}

/**
 * The chip shows up from the card it stands for: the card shrinks into it. The chip is drawn where it ends, and starts
 * over the card by a transform of its own, which the place it follows the pointer by (its translate) leaves be.
 * @param chip - the chip, just drawn.
 * @param card - where the card was, in viewport pixels.
 */
export function shrinkIntoChip(chip: HTMLElement, card: ScreenBox): void {
  if (isMotionReduced(chip.ownerDocument.defaultView)) return
  const to = screenBoxOf(chip)
  const shift = `translate(${String(card.left - to.left)}px, ${String(card.top - to.top)}px)`
  const stretch = `scale(${String(card.width / to.width)}, ${String(card.height / to.height)})`
  chip.animate([{ transform: `${shift} ${stretch}` }, { transform: 'none' }], { duration: DRAG_MS.shrink, easing: DRAG_EASE })
  const timing = { duration: DRAG_MS.shrink, easing: DRAG_EASE }
  for (const part of chip.children) part.animate([{ opacity: 0 }, { opacity: 0, offset: 1 - CONTENT_FADES_BY }, { opacity: 1 }], timing)
}

/**
 * A tab dragged out flies home as a faint chip to the place it goes back to (动画二「放回」).
 * @param card - the card it was dragged out as.
 * @param home - the place in the strip, in viewport pixels.
 */
export function returnTabCard(card: HTMLElement, home: ScreenBox): void {
  if (isMotionReduced(card.ownerDocument.defaultView)) return
  const { copy, over } = flyingCopyOf(card)
  const chip = { left: home.left, top: home.top, width: RETURNING_CHIP.width, height: RETURNING_CHIP.height }
  copy.animate([
    { transform: over(screenBoxOf(card)), opacity: 1 },
    { transform: over(chip), opacity: RETURNING_CHIP.opacity },
  ], { duration: DRAG_MS.back, easing: DRAG_EASE, fill: 'forwards' }).onfinish = () => { copy.remove() }
  fadeContentOf(copy, DRAG_MS.back)
}

/** How long after a tab starts home it opens again in its strip. */
export const RETURN_OPEN_DELAY_MS = DRAG_MS.back * RETURN_OPENS_AT

/** Where each tab of a strip is drawn on the screen, its left edge, by its id. */
export type TabPlaces = ReadonlyMap<string, number>

/**
 * Where the tabs of a strip are drawn, to slide them from there after the strip changes. On the screen, not in the
 * strip: a tab leaving can end the strip's overflow, and its scroll goes back with it.
 * @param strip - the strip.
 * @returns each tab's left on the screen, by its id.
 */
export function tabPlacesIn(strip: Element): TabPlaces {
  const places = new Map<string, number>()
  for (const tab of strip.querySelectorAll<HTMLElement>('[role="tab"]')) places.set(tab.dataset.tab ?? '', tab.getBoundingClientRect().left)
  return places
}

/**
 * The tabs of a strip that moved slide from where they were to where they are now, as one tab opens or closes among
 * them (并入, 放回, 脱出): only their transform moves, so the strip is laid out once, at its new widths.
 * @param strip - the strip, laid out anew.
 * @param before - where its tabs were.
 * @param timing - how long, after what delay; the tabs hold where they were through the delay.
 */
export function slideTabs(strip: Element, before: TabPlaces, timing: { readonly duration: number; readonly delay: number }): void {
  if (isMotionReduced(strip.ownerDocument.defaultView)) return
  const now = tabPlacesIn(strip)
  // The strip is drawn zoomed with its card: a screen pixel is less than one of the tab's own.
  const zoom = strip.getBoundingClientRect().width / Math.max(1, (strip as HTMLElement).offsetWidth)
  for (const tab of strip.querySelectorAll<HTMLElement>('[role="tab"]')) {
    const id = tab.dataset.tab ?? ''
    const was = before.get(id)
    const is = now.get(id)
    if (was === undefined || is === undefined || was === is) continue
    tab.animate([{ transform: `translateX(${String((was - is) / zoom)}px)` }, { transform: 'none' }], {
      duration: timing.duration, delay: timing.delay, easing: DRAG_EASE, fill: 'backwards',
    })
  }
}

/**
 * A tab that arrives in a strip opens to its width (并入, 放回): it is drawn at its width at once and unfolds from its
 * left edge, the tabs after it sliding aside (slideTabs) over the same time.
 * @param tab - the tab, just drawn at its full width.
 * @param delay - how long it waits closed first.
 */
export function openTab(tab: HTMLElement, delay: number): void {
  if (isMotionReduced(tab.ownerDocument.defaultView)) return
  tab.animate([{ transform: 'scaleX(0)', transformOrigin: 'left center', opacity: 0 }, { transform: 'none', transformOrigin: 'left center', opacity: 1 }], {
    duration: DRAG_MS.tabIn, delay, easing: DRAG_EASE, fill: 'backwards',
  })
}

/** A tab out of its strip while it is dragged, until it comes back or lands elsewhere. */
export interface LeavingTab {
  /** The tab comes back to its place (动画二 放回): it opens there again after a delay, the tabs after it sliding aside. */
  readonly comeBack: (delay: number) => void
  /** The tab is in its place again at once: the write that took it out did not land. */
  readonly restore: () => void
}

/** Put on a tab while it is out of its strip, valued with its width there: it takes no room (Canvas.module.css). */
const LEAVING_ATTRIBUTE = 'data-oa-leaving'

/**
 * How wide a tab is in its strip, in its own pixels: while it is out of the strip, as wide as it was there.
 * @param tab - the tab.
 * @returns its width.
 */
export function tabWidthOf(tab: HTMLElement): number {
  const widthThere = tab.getAttribute(LEAVING_ATTRIBUTE)
  return widthThere === null ? tab.offsetWidth : Number(widthThere)
}

/**
 * Clip a copy to what is seen of a box on the screen: a tab half scrolled out of its strip leaves as much of it as was
 * seen.
 * @param copy - the copy, laid out at its own size.
 * @param drawn - where the copy is drawn on the screen.
 * @param seen - what is seen.
 */
function clipCopyTo(copy: HTMLElement, drawn: ScreenBox, seen: DOMRect): void {
  const scale = drawn.width / Math.max(1, copy.offsetWidth)
  const cut = (amount: number): string => `${String(Math.max(0, amount) / scale)}px`
  copy.style.clipPath = `inset(${cut(seen.top - drawn.top)} ${cut(drawn.left + drawn.width - seen.right)} `
    + `${cut(drawn.top + drawn.height - seen.bottom)} ${cut(seen.left - drawn.left)})`
}

/**
 * A tab dragged out of its strip closes, and the tabs to its right take its place (动画二「脱出」). The strip is laid out
 * once without it; a copy of it narrows and fades where it was, and the tabs after it slide over, by their transforms.
 * @param tab - the tab.
 * @returns the leaving tab, to bring it back.
 */
export function closeTab(tab: HTMLElement): LeavingTab {
  const strip = tab.parentElement
  const before = strip === null ? new Map<string, number>() : tabPlacesIn(strip)
  const isReduced = isMotionReduced(tab.ownerDocument.defaultView)
  const was = screenBoxOf(tab)
  // The copy fades from what the tab shows now: dragged along its strip first, it is faint already.
  const shownOpacity = Number(getComputedStyle(tab).opacity)
  const flight = isReduced ? undefined : flyingCopyOf(tab)
  tab.setAttribute(LEAVING_ATTRIBUTE, String(tab.offsetWidth))
  if (flight !== undefined) {
    if (strip !== null) clipCopyTo(flight.copy, was, strip.getBoundingClientRect())
    const there = flight.over(was)
    flight.copy.animate([{ transform: there, opacity: shownOpacity }, { transform: `${there} scaleX(0)`, opacity: 0 }], {
      duration: DRAG_MS.collapse, easing: DRAG_EASE, fill: 'forwards',
    }).onfinish = () => { flight.copy.remove() }
  }
  if (strip !== null) slideTabs(strip, before, { duration: DRAG_MS.collapse, delay: 0 })
  return {
    comeBack: (delay) => {
      flight?.copy.remove()
      const away = strip === null ? new Map<string, number>() : tabPlacesIn(strip)
      tab.removeAttribute(LEAVING_ATTRIBUTE)
      if (strip !== null) slideTabs(strip, away, { duration: DRAG_MS.tabIn, delay })
      openTab(tab, delay)
    },
    restore: () => {
      flight?.copy.remove()
      tab.removeAttribute(LEAVING_ATTRIBUTE)
    },
  }
}

/** How long the tab left alone in a strip takes to lose its tab look (卡片实现规格 4.2: 200ms 褪掉). */
const TITLE_LINE_MS = 200

/**
 * The one tab left in a strip loses its fill and outline, as a title line has none (动画二「脱出」: 180 ms later, 200 ms).
 * @param tab - the tab left.
 * @returns the animation; undefined with reduced motion.
 */
export function fadeToTitleLine(tab: HTMLElement): Animation | undefined {
  if (isMotionReduced(tab.ownerDocument.defaultView)) return undefined
  return tab.animate([{}, { background: 'transparent', boxShadow: 'inset 0 0 0 1px transparent' }], {
    duration: TITLE_LINE_MS, delay: DRAG_MS.collapse, easing: DRAG_EASE, fill: 'forwards',
  })
}

/**
 * The tab a title line was grows its fill and outline as the line becomes a strip (卡片实现规格 4.2: 200ms 长出来).
 * @param tab - the tab, just drawn in the strip.
 * @param delay - how long it waits first.
 */
export function growTabLook(tab: HTMLElement, delay: number): void {
  if (isMotionReduced(tab.ownerDocument.defaultView)) return
  tab.animate([{ background: 'transparent', boxShadow: 'inset 0 0 0 1px transparent' }, {}], {
    duration: TITLE_LINE_MS, delay, easing: DRAG_EASE, fill: 'backwards',
  })
}

/**
 * The card a tab is dragged out as opens from a chip the tab's width to its full size (动画二「脱出」): it is laid out at
 * its full size once, and drawn from the chip's by its scale, from its top-left corner.
 * @param card - the card, just drawn at its full size.
 * @param chip - the chip's size, in the card's own (world) pixels.
 * @param chip.width - its width.
 * @param chip.height - its height.
 */
export function openTabCard(card: HTMLElement, chip: { readonly width: number; readonly height: number }): void {
  if (isMotionReduced(card.ownerDocument.defaultView) || card.offsetWidth === 0 || card.offsetHeight === 0) return
  card.animate([
    { scale: `${String(chip.width / card.offsetWidth)} ${String(chip.height / card.offsetHeight)}` },
    { scale: '1 1' },
  ], { duration: DRAG_MS.expand, easing: DRAG_EASE })
}

/**
 * Elements whose copy would load or play what they show. The picture keeps their box and shows the card's ground there
 * (负责人 12-17: iframe、video 先留底色，松手换成真内容).
 */
const LOADING_TAGS = new Set(['IFRAME', 'VIDEO', 'AUDIO', 'EMBED', 'OBJECT', 'CANVAS'])
/** The attributes by which those elements load. */
const LOADING_ATTRIBUTES = ['src', 'srcdoc', 'srcset', 'data', 'poster'] as const

/** What a still picture of a card's body is built from, read once from the page. */
interface PictureSource {
  /** The body's box on the screen: what lies outside it is not seen. */
  readonly seen: DOMRect
  /** Screen pixels per layout pixel: the world is drawn zoomed. */
  readonly zoom: number
  /** The copies that are scrolled, with the scroll of the element each copies; set once the picture is in the page. */
  readonly scrolled: Array<readonly [HTMLElement, number, number]>
}

/**
 * An empty box as large as an element, in its place: what is not seen keeps the layout of what is, at a fraction of the
 * cost (C11 bench: a chat of 200 messages is 5567 elements, 33 to 41 ms to style and lay out in full, 6 ms this way).
 * @param original - the element.
 * @param box - its box on the screen.
 * @param zoom - screen pixels per layout pixel.
 * @returns the box.
 */
function shellOf(original: Element, box: DOMRect, zoom: number): Element {
  const shell = original.cloneNode(false) as Element
  keepOnlyThePicture(shell)
  for (const name of LOADING_ATTRIBUTES) shell.removeAttribute(name)
  if (!(shell instanceof HTMLElement)) return shell
  Object.assign(shell.style, {
    boxSizing: 'border-box', width: `${String(box.width / zoom)}px`, height: `${String(box.height / zoom)}px`,
    minWidth: '0', minHeight: '0', overflow: 'hidden',
  })
  // An empty box would match the rules for empty things (a chat hides an empty flow item), and lose its place.
  shell.append(original.ownerDocument.createElement('i'))
  return shell
}

/**
 * A copy of an element and of what is seen of it, as deep as it is seen.
 * @param original - the element.
 * @param source - what the picture is built from.
 * @returns the copy.
 */
function seenCopyOf(original: Element, source: PictureSource): Element {
  const copy = original.cloneNode(false) as Element
  keepOnlyThePicture(copy)
  const isScrolled = original.scrollTop !== 0 || original.scrollLeft !== 0
  if (isScrolled && copy instanceof HTMLElement) source.scrolled.push([copy, original.scrollTop, original.scrollLeft])
  for (const child of original.childNodes) {
    if (!(child instanceof Element)) {
      copy.append(child.cloneNode(false))
      continue
    }
    const box = child.getBoundingClientRect()
    // A box of no size draws nothing of its own (display: contents, a slot): what it holds is looked at one by one.
    const hasNoBox = box.width === 0 && box.height === 0
    const isSeen = box.right > source.seen.left && box.left < source.seen.right
      && box.bottom > source.seen.top && box.top < source.seen.bottom
    const isLoading = LOADING_TAGS.has(child.tagName)
    if (isLoading || !(hasNoBox || isSeen)) copy.append(shellOf(child, box, source.zoom))
    else copy.append(seenCopyOf(child, source))
  }
  return copy
}

/**
 * A card dragged out of a tab shows a still picture of that tab's content, fading in as the card opens (卡片实现规格
 * 11.3 脱出, D12). The content itself stays mounted in the card the tab leaves (C11); a second live mount would run the
 * component twice in one window and cost a whole plugin mount on the frame the tab comes out (200 to 300 ms for a long
 * chat), so the card shows a copy, and the real content mounts once, when the tab is dropped.
 * @param holder - where the picture goes: the part of the dragged-out card under its header.
 * @param body - the body of the card the tab leaves, showing the tab.
 */
export function showContentPicture(holder: HTMLElement, body: HTMLElement): void {
  const seen = body.getBoundingClientRect()
  const zoom = body.offsetWidth === 0 ? 1 : seen.width / body.offsetWidth
  const source: PictureSource = { seen, zoom, scrolled: [] }
  const picture = seenCopyOf(body, source) as HTMLElement
  picture.inert = true
  picture.setAttribute('aria-hidden', 'true')
  // A picture of a fixed size, laid out once: the card opening around it does not lay it out again each frame.
  Object.assign(picture.style, {
    width: `${String(body.offsetWidth)}px`, height: `${String(body.offsetHeight)}px`, flex: 'none', contain: 'strict',
  })
  holder.append(picture)
  for (const [copy, top, left] of source.scrolled) {
    copy.scrollTop = top
    copy.scrollLeft = left
  }
  if (isMotionReduced(holder.ownerDocument.defaultView)) return
  picture.animate([{ opacity: 0 }, { opacity: 1 }], { duration: DRAG_MS.expand, easing: DRAG_EASE })
}

/**
 * A card moved by its header flies back to where the move began (Esc): it is put there at once and drawn from where it
 * was by its translate.
 * @param card - the card, put back.
 * @param from - where it was drawn, in its own (world) pixels.
 * @param from.left - its left.
 * @param from.top - its top.
 */
export function flyCardBack(card: HTMLElement, from: { readonly left: number; readonly top: number }): void {
  if (isMotionReduced(card.ownerDocument.defaultView)) return
  card.animate([
    { translate: `${String(from.left - card.offsetLeft)}px ${String(from.top - card.offsetTop)}px` },
    { translate: '0px 0px' },
  ], { duration: DRAG_MS.back, easing: DRAG_EASE })
}
