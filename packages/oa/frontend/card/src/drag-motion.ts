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
  /** Reveal the merge destination, or return to the original scroll position on cancellation. */
  reveal: 160,
  restoreStrip: 180,
  /** A card held over a header this long shrinks to its chip. Passing over one changes nothing. */
  dwell: 120,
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
  /** A cancelled move flies back. */
  back: 220,
  /** A tab dragged out leaves its strip. */
  collapse: 180,
  /** The chip a tab is dragged out as opens into a card. */
  expand: 180,
  /** A card grows to the whole window, or goes back to its place. */
  maximize: 240,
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

/** An embedded page loads again in every copy, sends its requests twice and can be heard twice. */
const EMBEDDED_PAGES = 'iframe, embed, object'

/**
 * Leave the place of every embedded page in a copied element empty.
 * @param copy - the copy, not in the page yet.
 */
function leaveOutEmbeddedPages(copy: HTMLElement): void {
  for (const page of copy.querySelectorAll(EMBEDDED_PAGES)) {
    const blank = copy.ownerDocument.createElement('div')
    blank.className = page.className
    blank.style.cssText = page.getAttribute('style') ?? ''
    page.replaceWith(blank)
  }
}

/** A copy flying over everything, and where to draw it over a box on the screen. */
interface Flight {
  readonly copy: HTMLElement
  /** The keyframe that draws the copy over a box on the screen: moved there and as large, never stretched. */
  readonly over: (box: ScreenBox) => Keyframe
}

/**
 * A copy of an element over everything, at the same place on the screen, for a flight that outlives the element. It is
 * moved and sized to each box it flies through, and drawn zoomed as the element is by one scale, the same both ways and
 * all through the flight: a scale that changed with the box would stretch its words, icons and ring out of shape (测试员
 * 12-19). Laid out at its size on the screen instead, a card zoomed out would draw its content larger from the first
 * frame on.
 * @param element - the element.
 * @returns the copy, already in the page, and how to put it over a box; remove it when its flight ends.
 */
function flyingCopyOf(element: HTMLElement): Flight {
  const from = screenBoxOf(element)
  const width = element.offsetWidth === 0 ? from.width : element.offsetWidth
  const height = element.offsetHeight === 0 ? from.height : element.offsetHeight
  const zoom = from.width / Math.max(1, width)
  const over = (box: ScreenBox): Keyframe => ({
    transform: `translate(${String(box.left - from.left)}px, ${String(box.top - from.top)}px) scale(${String(zoom)})`,
    width: `${String(box.width / zoom)}px`,
    height: `${String(box.height / zoom)}px`,
  })
  const copy = element.cloneNode(true) as HTMLElement
  leaveOutEmbeddedPages(copy)
  for (const part of [copy, ...copy.querySelectorAll('*')]) keepOnlyThePicture(part)
  Object.assign(copy.style, {
    position: 'fixed', left: `${String(from.left)}px`, top: `${String(from.top)}px`, width: `${String(width)}px`,
    height: `${String(height)}px`, margin: '0', translate: 'none', scale: 'none', transformOrigin: '0 0',
    transform: String(over(from).transform), zIndex: '2147483647', pointerEvents: 'none',
  })
  const surface = element.closest('.oa-surface') ?? element.ownerDocument.body
  surface.append(copy)
  return { copy, over }
}

/**
 * Hold what a copy shows where it is in the element and at its size, so the copy's edge cuts it as the copy changes size
 * and nothing in it is laid out again: a card's header and body, a tab's icon, name and ×. Laid out again, a card's whole
 * chat would be laid out each frame, and a tab's name cut short anew each frame. The copy loses its padding, which would
 * keep it from narrowing below it; what it holds stays put without it.
 * @param copy - the copy.
 * @param element - the element it copies.
 */
function holdContent(copy: HTMLElement, element: HTMLElement): void {
  const box = element.getBoundingClientRect()
  const zoom = box.width / Math.max(1, element.offsetWidth)
  const originals = [...element.children]
  for (const [index, part] of [...copy.children].entries()) {
    const original = originals[index]
    if (!(part instanceof HTMLElement) || !(original instanceof HTMLElement)) continue
    const place = original.getBoundingClientRect()
    Object.assign(part.style, {
      position: 'absolute', margin: '0', boxSizing: 'border-box', contain: 'strict',
      left: `${String((place.left - box.left) / zoom - element.clientLeft)}px`, top: `${String((place.top - box.top) / zoom - element.clientTop)}px`,
      width: `${String(original.offsetWidth)}px`, height: `${String(original.offsetHeight)}px`,
    })
  }
  Object.assign(copy.style, { padding: '0', minWidth: '0', minHeight: '0', overflow: 'hidden' })
}

/**
 * @param place - the insertion line or the visible destination in the header.
 * @param inserting - an insertion line marks a position, not a width limit.
 * @returns the chip's final box in screen pixels.
 */
export function landingBox(place: Element, inserting: boolean): ScreenBox {
  const box = screenBoxOf(place)
  const width = inserting ? LANDING_CHIP.width : Math.min(LANDING_CHIP.width, box.width)
  const height = inserting ? LANDING_CHIP.height : Math.min(LANDING_CHIP.height, box.height)
  return { left: box.left, top: box.top + (box.height - height) / 2, width, height }
}

/**
 * The chip flies into the header it merges into, shrinking and fading over its last quarter: to the insertion line, or to
 * the tab every tab it carries merges into (卡片实现规格 11.2 并入).
 * @param chip - the chip.
 * @param landsAt - the chip's final box.
 */
export function landChip(chip: HTMLElement, landsAt: ScreenBox): void {
  if (isMotionReduced(chip.ownerDocument.defaultView)) return
  const { copy, over } = flyingCopyOf(chip)
  // The space reserved for the count would keep the copy wider than an icon tab.
  if (landsAt.width < LANDING_CHIP.width) copy.style.paddingRight = '0'
  const landed = over(landsAt)
  const landing = { copy, landedLeft: landsAt.left, zoom: screenBoxOf(chip).width / Math.max(1, chip.offsetWidth) }
  landingChip = landing
  copy.animate([
    { ...over(screenBoxOf(chip)), opacity: 1 },
    { ...landed, opacity: 1, offset: LANDING_FADES_FROM },
    { ...landed, opacity: 0 },
  ], { duration: DRAG_MS.fly, easing: DRAG_EASE, fill: 'forwards' }).onfinish = () => {
    copy.remove()
    if (landingChip === landing) landingChip = undefined
  }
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
    { ...over(screenBoxOf(chip)), opacity: 1 },
    { ...over(card), opacity: 0 },
  ], { duration, easing: DRAG_EASE, fill: 'forwards' }).onfinish = () => { copy.remove() }
}

/**
 * The chip shows up from the card it stands for: the card shrinks into it. The chip is drawn where it ends, and starts
 * over the card, as large: moved there by a transform of its own, which the place it follows the pointer by (its
 * translate) leaves be, and sized by its width and height, so its name and ring keep their own size all the way.
 * @param chip - the chip, just drawn.
 * @param card - where the card was, in viewport pixels.
 */
export function shrinkIntoChip(chip: HTMLElement, card: ScreenBox): void {
  if (isMotionReduced(chip.ownerDocument.defaultView) || chip.offsetWidth === 0) return
  const to = screenBoxOf(chip)
  const zoom = to.width / chip.offsetWidth
  chip.animate([
    {
      transform: `translate(${String(card.left - to.left)}px, ${String(card.top - to.top)}px)`,
      width: `${String(card.width / zoom)}px`, height: `${String(card.height / zoom)}px`,
    },
    { transform: 'none', width: `${String(chip.offsetWidth)}px`, height: `${String(chip.offsetHeight)}px` },
  ], { duration: DRAG_MS.shrink, easing: DRAG_EASE })
}

/**
 * A tab dragged out flies home as a faint chip to the place it goes back to (动画二「放回」).
 * @param card - the card it was dragged out as.
 * @param home - the place in the strip, in viewport pixels.
 */
export function returnTabCard(card: HTMLElement, home: ScreenBox): void {
  if (isMotionReduced(card.ownerDocument.defaultView)) return
  const { copy, over } = flyingCopyOf(card)
  holdContent(copy, card)
  const chip = { left: home.left, top: home.top, width: RETURNING_CHIP.width, height: RETURNING_CHIP.height }
  copy.animate([
    { ...over(screenBoxOf(card)), opacity: 1 },
    { ...over(chip), opacity: RETURNING_CHIP.opacity },
  ], { duration: DRAG_MS.back, easing: DRAG_EASE, fill: 'forwards' }).onfinish = () => { copy.remove() }
}

/** How long after a tab starts home it opens again in its strip. */
export const RETURN_OPEN_DELAY_MS = DRAG_MS.back * RETURN_OPENS_AT

/** Where a tab of a strip is drawn on the screen: its left edge and its width. */
export interface TabPlace {
  readonly left: number
  readonly width: number
}

/** Where each tab of a strip is drawn on the screen, by its id. */
export type TabPlaces = ReadonlyMap<string, TabPlace>

/**
 * Where the tabs of a strip are drawn, to slide them from there after the strip changes. On the screen, not in the
 * strip: a tab leaving can end the strip's overflow, and its scroll goes back with it.
 * @param strip - the strip.
 * @returns each tab's place on the screen, by its id.
 */
export function tabPlacesIn(strip: Element): TabPlaces {
  const places = new Map<string, TabPlace>()
  for (const tab of strip.querySelectorAll<HTMLElement>('[role="tab"]')) {
    const box = tab.getBoundingClientRect()
    places.set(tab.dataset.tab ?? '', { left: box.left, width: box.width })
  }
  return places
}

/**
 * A keyframe that shows a tab from its left edge as wide as given, by a mask. A mask only paints: the tab takes the
 * pointer across its whole box all along, where a clip would also cut where it can be pressed, and a press on a tab
 * still opening would land beside it (测试员 12-19 T-O8).
 * @param width - how much of the tab shows, a length or a percentage of its width.
 * @returns the keyframe.
 */
function shownTo(width: string): Keyframe {
  return { maskImage: 'linear-gradient(#000, #000)', maskRepeat: 'no-repeat', maskSize: `${width} 100%` }
}

/**
 * The tabs of a strip that moved slide from where they were to where they are now, as one tab opens or closes among
 * them (并入, 放回, 脱出): the strip is laid out once, at its new widths, and only their transforms move. A tab that got
 * wider is shown to its new width from its old one, its right edge going along with the next tab's left: drawn at once
 * at its new width, its name would lie over the next tab's, or over the copy of a tab closing there (测试员 12-19). One
 * that got narrower is drawn so at once, which leaves room and covers nothing.
 * @param strip - the strip, laid out anew.
 * @param before - where its tabs were.
 * @param timing - how long, after what delay; the tabs hold where they were through the delay.
 * @returns the simultaneous slides, so a strip can measure once transforms stop extending its scrollable area.
 */
export function slideTabs(strip: Element, before: TabPlaces, timing: { readonly duration: number; readonly delay: number }): Animation[] {
  const slides: Animation[] = []
  if (isMotionReduced(strip.ownerDocument.defaultView)) return slides
  const now = tabPlacesIn(strip)
  // The strip is drawn zoomed with its card: a screen pixel is less than one of the tab's own.
  const zoom = strip.getBoundingClientRect().width / Math.max(1, (strip as HTMLElement).offsetWidth)
  for (const tab of strip.querySelectorAll<HTMLElement>('[role="tab"]')) {
    const id = tab.dataset.tab ?? ''
    const was = before.get(id)
    const is = now.get(id)
    if (was === undefined || is === undefined) continue
    // A tab that had no width is one coming back: it opens by itself (openTab).
    const grown = was.width > 0 ? Math.max(0, is.width - was.width) : 0
    if (was.left === is.left && grown === 0) continue
    const from: Keyframe = { transform: `translateX(${String((was.left - is.left) / zoom)}px)` }
    const to: Keyframe = { transform: 'none' }
    // Only a tab that grew is masked: a mask would also cut off what a tab draws outside its box.
    if (grown > 0) {
      Object.assign(from, shownTo(`calc(100% - ${String(grown / zoom)}px)`))
      Object.assign(to, shownTo('100%'))
    }
    slides.push(tab.animate([from, to], { duration: timing.duration, delay: timing.delay, easing: DRAG_EASE, fill: 'backwards' }))
  }
  return slides
}

/**
 * The copy of the chip landing in a header while it flies there, and where it lands on the screen and how zoomed: the tab
 * it becomes wipes it away as that tab opens (openTab), so the chip's name and the tab's are never drawn over each other.
 */
let landingChip: { readonly copy: HTMLElement; readonly landedLeft: number; readonly zoom: number } | undefined

/**
 * A tab that arrives in a strip opens to its width (并入, 放回): it is drawn at its width and in its place at once, and
 * shown from its left edge, its right edge going along with the tabs after it as they slide aside (slideTabs) over the
 * same time. Its name is laid out once, at its own size: only the edge that shows it moves, and it can be pressed and
 * dragged from the first frame.
 * @param tab - the tab, just drawn at its full width.
 * @param delay - how long it waits closed first.
 */
export function openTab(tab: HTMLElement, delay: number): void {
  if (isMotionReduced(tab.ownerDocument.defaultView)) return
  const timing = { duration: DRAG_MS.tabIn, delay, easing: DRAG_EASE }
  tab.animate([{ ...shownTo('0%'), opacity: 0 }, { ...shownTo('100%'), opacity: 1 }], { ...timing, fill: 'backwards' })
  const chip = landingChip
  if (chip === undefined || !chip.copy.isConnected) return
  // The chip is cut from its left up to the tab's right edge as the edge moves, in the chip's own pixels where it lands.
  const tabBox = tab.getBoundingClientRect()
  const cut = (edge: number): string => `inset(0 0 0 ${String(Math.max(0, edge - chip.landedLeft) / chip.zoom)}px)`
  chip.copy.animate([{ clipPath: cut(tabBox.left) }, { clipPath: cut(tabBox.right) }], { ...timing, fill: 'both' })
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
 * The clip that leaves off what is not seen of a copy at a place on the screen: a tab half scrolled out of its strip
 * leaves as much of it as was seen.
 * @param place - where the copy is drawn.
 * @param seen - what is seen of the strip.
 * @param zoom - screen pixels per pixel of the copy's own.
 * @returns the clip, in the copy's own pixels.
 */
function clipToSeen(place: ScreenBox, seen: DOMRect, zoom: number): string {
  const cut = (amount: number): string => `${String(Math.max(0, amount) / zoom)}px`
  return `inset(${cut(seen.top - place.top)} ${cut(place.left + place.width - seen.right)} ${cut(place.top + place.height - seen.bottom)} `
    + `${cut(seen.left - place.left)})`
}

/**
 * A tab dragged out of its strip closes, and the tabs to its right take its place (动画二「脱出」). The strip is laid out
 * once without it; a copy of it narrows to its left edge and fades where it was, its icon and name held at their size and
 * cut by its right edge; it slides to where the strip leaves it no room, the tabs before it growing into the room it leaves
 * and the tabs after it sliding over (slideTabs), each edge along with the one next to it: no two names are ever drawn
 * over each other.
 * @param tab - the tab.
 * @returns the leaving tab, to bring it back.
 */
export function closeTab(tab: HTMLElement): LeavingTab {
  const strip = tab.parentElement
  const before = strip === null ? new Map<string, TabPlace>() : tabPlacesIn(strip)
  const isReduced = isMotionReduced(tab.ownerDocument.defaultView)
  const was = screenBoxOf(tab)
  // The copy fades from what the tab shows now: dragged along its strip first, it is faint already.
  const shownOpacity = Number(getComputedStyle(tab).opacity)
  const flight = isReduced ? undefined : flyingCopyOf(tab)
  tab.setAttribute(LEAVING_ATTRIBUTE, String(tab.offsetWidth))
  if (flight !== undefined) {
    holdContent(flight.copy, tab)
    const gone = { ...was, left: tab.getBoundingClientRect().left, width: 0 }
    const zoom = was.width / Math.max(1, flight.copy.offsetWidth)
    const seen = strip?.getBoundingClientRect()
    const clipOf = (place: ScreenBox): string => (seen === undefined ? 'none' : clipToSeen(place, seen, zoom))
    flight.copy.animate([
      { ...flight.over(was), clipPath: clipOf(was), opacity: shownOpacity },
      { ...flight.over(gone), clipPath: clipOf(gone), opacity: 0 },
    ], { duration: DRAG_MS.collapse, easing: DRAG_EASE, fill: 'forwards' }).onfinish = () => { flight.copy.remove() }
  }
  if (strip !== null) slideTabs(strip, before, { duration: DRAG_MS.collapse, delay: 0 })
  return {
    comeBack: (delay) => {
      flight?.copy.remove()
      const away = strip === null ? new Map<string, TabPlace>() : tabPlacesIn(strip)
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

/**
 * The card a tab is dragged out as opens from a chip the tab's width to its full size (动画二「脱出」), by its width and
 * height, so its title and ring keep their own size all the way. Its content is laid out once at its full size and cut
 * by the card's edge: a frame lays out the card's box and header and nothing more.
 * @param card - the card, just drawn at its full size.
 * @param body - the card's content.
 * @param chip - the chip's size, in the card's own (world) pixels.
 * @param chip.width - its width.
 * @param chip.height - its height.
 * @returns the animation while the card's size changes; undefined when it has its full size at once.
 */
export function openTabCard(
  card: HTMLElement, body: HTMLElement, chip: { readonly width: number; readonly height: number },
): Animation | undefined {
  if (isMotionReduced(card.ownerDocument.defaultView) || card.offsetWidth === 0 || card.offsetHeight === 0) return
  const timing = { duration: DRAG_MS.expand, easing: DRAG_EASE }
  const release = holdBody(card, body, '0px')
  body.animate([{ opacity: 0 }, { opacity: 1 }], timing)
  const opening = card.animate([
    { width: `${String(chip.width)}px`, height: `${String(chip.height)}px` },
    { width: `${String(card.offsetWidth)}px`, height: `${String(card.offsetHeight)}px` },
  ], timing)
  opening.addEventListener('finish', release)
  opening.addEventListener('cancel', release)
  return opening
}

/**
 * A card grows to the whole window, or goes back to its place: its edge moves and its content, laid out once at the size
 * it ends with, stays in the middle.
 * @param card - the card, just drawn where it ends.
 * @param parts - its header and its content.
 * @param parts.head - the header, drawn anew for its new width.
 * @param parts.body - the content.
 * @param from - where the card was, in viewport pixels, and how round its corners were.
 * @returns the animation and how to end it early; undefined with reduced motion.
 */
export function resizeCard(
  card: HTMLElement, { head, body }: { readonly head: HTMLElement; readonly body: HTMLElement },
  from: ScreenBox & { readonly radius: string },
): { readonly animation: Animation; readonly stop: () => void } | undefined {
  if (isMotionReduced(card.ownerDocument.defaultView) || card.offsetWidth === 0 || card.offsetHeight === 0) return
  const to = screenBoxOf(card)
  const zoom = to.width / card.offsetWidth
  const timing = { duration: DRAG_MS.maximize, easing: DRAG_EASE }
  const release = holdBody(card, body, `calc(50% - ${String(body.offsetWidth / 2)}px)`)
  card.dataset.resizing = ''
  body.animate([{ opacity: 0 }, { opacity: 1 }], timing)
  head.animate([{ opacity: 0.2 }, { opacity: 1 }], timing)
  const animation = card.animate([
    {
      translate: `${String(from.left - to.left)}px ${String(from.top - to.top)}px`,
      width: `${String(from.width / zoom)}px`, height: `${String(from.height / zoom)}px`, borderRadius: from.radius,
    },
    {
      translate: '0px 0px', width: `${String(card.offsetWidth)}px`, height: `${String(card.offsetHeight)}px`,
      borderRadius: getComputedStyle(card).borderRadius,
    },
  ], timing)
  const finish = (): void => { release(); delete card.dataset.resizing }
  animation.addEventListener('finish', finish)
  // The cancel event comes later, when the next resize may already hold the content.
  return { animation, stop: () => { animation.cancel(); finish() } }
}

/**
 * Keep a card's content at its present size while the card's own size is animated.
 * @param card - the card, at the size it ends with.
 * @param body - its content.
 * @param left - where the content's left edge stays in the card.
 * @returns gives the content back to the card's layout.
 */
function holdBody(card: HTMLElement, body: HTMLElement, left: string): () => void {
  const { offsetWidth: width, offsetHeight: height } = body
  Object.assign(body.style, {
    flex: 'none', contain: 'strict', width: `${String(width)}px`, height: `${String(height)}px`, marginLeft: left,
  })
  card.style.overflow = 'clip'
  return () => {
    Object.assign(body.style, { flex: '', contain: '', width: '', height: '', marginLeft: '' })
    card.style.overflow = ''
  }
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
