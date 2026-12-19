/**
 * The thin scrollbar of everything that scrolls in OpenAtelier (主人 12-17: 放不下就要能滚，滚动条要细): its thumb shows
 * only while its scroller scrolls or the pointer is over that scroller. Put {@link QUIET_SCROLL_CLASS} on a root and
 * {@link followScrolling} as its ref; the root may scroll itself or hold the scrollers. The look is in
 * QuietScroll.module.css.
 * @module
 */
import classes from './QuietScroll.module.css'

/** The class of a root whose scrollers draw the thin scrollbar. */
export const QUIET_SCROLL_CLASS = classes.quiet
/**
 * The class of a list that scrolls and fades out over 16 px at whichever end has more of it out of sight; as a flex
 * child it takes the room left.
 */
export const FADING_ENDS_CLASS = classes.fadingEnds

/** How long after the last scroll the thumb stays shown. */
const SCROLL_IDLE_MS = 800
/** Put on a scroller while it scrolls, and a moment after. */
const SCROLLING_ATTRIBUTE = 'data-oa-scrolling'
/**
 * Put on the scroller the pointer is over. Its thumb shows by this mark on the scroller itself: Chromium does not match
 * a scroller's own `:hover` before its scrollbar's pseudo-elements, and an ancestor's `:hover` there restyled the whole
 * subtree under that ancestor each time the pointer crossed its edge (a card of a 20-turn chat: 1537 elements).
 */
const POINTER_OVER_ATTRIBUTE = 'data-oa-pointer-over'
const SCROLLING_OVERFLOW = /\b(?:auto|scroll)\b/

/**
 * Whether an element scrolls and has something to scroll: it draws a scrollbar.
 * @param element - the element.
 * @returns whether it does.
 */
function isScroller(element: HTMLElement): boolean {
  const hasMore = element.scrollHeight > element.clientHeight || element.scrollWidth > element.clientWidth
  if (!hasMore) return false
  const style = getComputedStyle(element)
  return SCROLLING_OVERFLOW.test(style.overflowY) || SCROLLING_OVERFLOW.test(style.overflowX)
}

/**
 * The nearest scroller an element is in, up to a root.
 * @param element - where the pointer is.
 * @param root - the quiet root.
 * @returns the scroller; undefined when none is between them.
 */
function scrollerOf(element: Element | null, root: HTMLElement): HTMLElement | undefined {
  for (let at = element; at !== null; at = at.parentElement) {
    if (at instanceof HTMLElement && isScroller(at)) return at
    if (at === root) return undefined
  }
  return undefined
}

/**
 * Mark the scrollers inside a root, and the root itself, while they scroll and while the pointer is over them; a ref
 * callback.
 * @param root - the element the quiet scrollbar's class is on, or null as React detaches it.
 * @returns the release, which clears the marks.
 */
export function followScrolling(root: HTMLElement | null): (() => void) | undefined {
  if (root === null) return undefined
  const timers = new Map<HTMLElement, number>()
  const onScroll = (event: Event): void => {
    const target = event.target
    if (!(target instanceof HTMLElement)) return
    window.clearTimeout(timers.get(target))
    target.setAttribute(SCROLLING_ATTRIBUTE, '')
    const timer = window.setTimeout(() => {
      target.removeAttribute(SCROLLING_ATTRIBUTE)
      timers.delete(target)
    }, SCROLL_IDLE_MS)
    timers.set(target, timer)
  }
  let pointed: HTMLElement | undefined
  const point = (scroller: HTMLElement | undefined): void => {
    if (scroller === pointed) return
    pointed?.removeAttribute(POINTER_OVER_ATTRIBUTE)
    scroller?.setAttribute(POINTER_OVER_ATTRIBUTE, '')
    pointed = scroller
  }
  const onPointerOver = (event: PointerEvent): void => {
    point(scrollerOf(event.target instanceof Element ? event.target : null, root))
  }
  const onPointerLeave = (): void => { point(undefined) }
  root.addEventListener('scroll', onScroll, true)
  root.addEventListener('pointerover', onPointerOver)
  root.addEventListener('pointerleave', onPointerLeave)
  return () => {
    root.removeEventListener('scroll', onScroll, true)
    root.removeEventListener('pointerover', onPointerOver)
    root.removeEventListener('pointerleave', onPointerLeave)
    point(undefined)
    for (const [target, timer] of timers) {
      window.clearTimeout(timer)
      target.removeAttribute(SCROLLING_ATTRIBUTE)
    }
  }
}
