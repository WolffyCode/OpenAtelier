/**
 * The head of a maximized card with one tab (卡片实现规格 7, owner 2026-12-19): out of sight, it comes down while the
 * pointer is at the window's top edge, and goes back up a second after the pointer leaves it, so 「还原」 and 「关闭」 are
 * there when looked for and nothing covers the content otherwise.
 * @module
 */
import { useEffect, useState, type RefObject } from 'react'

/** The head comes down with the pointer this close to the window's top. */
export const HEAD_REVEAL_EDGE_PX = 6
/** Left, it goes back up this long after. */
export const HEAD_HIDE_AFTER_MS = 1000

/**
 * Whether the tucked head is out now.
 * @param isTucked - whether the card's head is tucked away: a maximized card with one tab.
 * @param head - the head, whose box keeps it out while the pointer is over it.
 * @returns true while it is out.
 */
export function useHeadAtTopEdge(isTucked: boolean, head: RefObject<HTMLElement | null>): boolean {
  const [isOut, setOut] = useState(false)
  useEffect(() => {
    if (!isTucked) return undefined
    let hiding: ReturnType<typeof setTimeout> | undefined
    const keepOut = () => {
      clearTimeout(hiding)
      hiding = undefined
      setOut(true)
    }
    const onMove = (event: PointerEvent) => {
      // Tucked away, the head's box ends at the window's top, so only the edge brings it out.
      const headBottom = head.current?.getBoundingClientRect().bottom ?? 0
      const isWanted = event.clientY <= HEAD_REVEAL_EDGE_PX || event.clientY < headBottom
      if (isWanted) {
        keepOut()
        return
      }
      hiding ??= setTimeout(() => {
        hiding = undefined
        setOut(false)
      }, HEAD_HIDE_AFTER_MS)
    }
    window.addEventListener('pointermove', onMove)
    return () => {
      window.removeEventListener('pointermove', onMove)
      clearTimeout(hiding)
      setOut(false)
    }
  }, [isTucked, head])
  return isTucked && isOut
}
