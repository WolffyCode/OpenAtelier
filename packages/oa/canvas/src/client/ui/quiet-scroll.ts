/**
 * The thin scrollbar the whole canvas draws (主人 12-17: 放不下就要能滚，滚动条要细): its thumb shows only while what is
 * under it scrolls or the pointer is over it. This marks each scroller inside a root while it scrolls; the look is in
 * QuietScroll.module.css, put on the same root.
 * @module
 */

/** How long after the last scroll the thumb stays shown. */
const SCROLL_IDLE_MS = 800
/** Put on a scroller while it scrolls, and a moment after. */
const SCROLLING_ATTRIBUTE = 'data-oa-scrolling'

/**
 * Mark the scrollers inside a root while they scroll; a ref callback.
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
