/**
 * The thin scrollbar of everything that scrolls in OpenAtelier (主人 12-17: 放不下就要能滚，滚动条要细): its thumb shows
 * only while its scroller scrolls or the pointer is over the root. Put {@link QUIET_SCROLL_CLASS} on a root and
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
 * Mark the scrollers inside a root, and the root itself, while they scroll; a ref callback.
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
  root.addEventListener('scroll', onScroll, true)
  return () => {
    root.removeEventListener('scroll', onScroll, true)
    for (const [target, timer] of timers) {
      window.clearTimeout(timer)
      target.removeAttribute(SCROLLING_ATTRIBUTE)
    }
  }
}
