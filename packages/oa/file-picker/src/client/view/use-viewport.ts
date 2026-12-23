/**
 * What of a scroller is in sight, and keeping one line of it there.
 * @module
 */
import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { scrollTopFor, type Viewport } from '../model/drawn-range.ts'

const NOTHING_IN_SIGHT: Viewport = { scrollTop: 0, width: 0, height: 0 }

function viewportOf({ scrollTop, clientWidth, clientHeight }: HTMLElement): Viewport {
  return { scrollTop, width: clientWidth, height: clientHeight }
}

/** @returns the ref of a scroller, and what of it is in sight, told anew as it scrolls and changes size. */
export function useViewport(): readonly [RefObject<HTMLDivElement | null>, Viewport] {
  const scroller = useRef<HTMLDivElement>(null)
  const [viewport, setViewport] = useState(NOTHING_IN_SIGHT)
  useLayoutEffect(() => {
    const element = scroller.current
    if (element === null) return undefined
    const look = (): void => { setViewport(viewportOf(element)) }
    look()
    const sizes = new ResizeObserver(look)
    sizes.observe(element)
    element.addEventListener('scroll', look, { passive: true })
    return () => {
      sizes.disconnect()
      element.removeEventListener('scroll', look)
    }
  }, [])
  return [scroller, viewport]
}

/**
 * Scroll a line into sight when it becomes another one.
 * @param scroller - the scroller.
 * @param line - which line; negative for none.
 * @param lineHeight - the height of every line.
 */
export function useLineInSight(scroller: RefObject<HTMLDivElement | null>, line: number, lineHeight: number): void {
  useLayoutEffect(() => {
    const element = scroller.current
    if (element === null || line < 0) return
    const scrollTop = scrollTopFor(line, lineHeight, viewportOf(element))
    if (scrollTop !== element.scrollTop) element.scrollTop = scrollTop
  }, [scroller, line, lineHeight])
}
