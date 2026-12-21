/**
 * The head of a maximized card with one tab (卡片实现规格 7, owner 2026-12-19): out of sight, it comes down while the
 * pointer is at the window's top edge, and goes back up a second after the pointer leaves it, so 「联动」, 「+」 and 「还原」 are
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
 * @param menuOpen - a menu or link panel opened from this head.
 * @returns true while it is out.
 */
export function useHeadAtTopEdge(isTucked: boolean, head: RefObject<HTMLElement | null>, menuOpen: boolean): boolean {
  const [pointed, setPointed] = useState(false)
  const [focused, setFocused] = useState(false)
  const [isOut, setOut] = useState(false)
  useEffect(() => {
    const row = head.current
    if (!isTucked || !row) return undefined
    const onMove = (event: PointerEvent) => {
      setPointed(event.clientY <= HEAD_REVEAL_EDGE_PX || event.clientY < row.getBoundingClientRect().bottom)
    }
    const leave = () => { setPointed(false) }
    const onFocus = () => { setFocused(row.querySelector(':focus-visible') !== null) }
    const onBlur = () => { setFocused(false) }
    window.addEventListener('pointermove', onMove)
    document.addEventListener('pointerleave', leave)
    row.addEventListener('focusin', onFocus)
    row.addEventListener('focusout', onBlur)
    return () => {
      window.removeEventListener('pointermove', onMove)
      document.removeEventListener('pointerleave', leave)
      row.removeEventListener('focusin', onFocus)
      row.removeEventListener('focusout', onBlur)
      setPointed(false)
      setFocused(false)
    }
  }, [isTucked, head])
  const wanted = pointed || focused || menuOpen
  useEffect(() => {
    if (!isTucked || wanted) {
      setOut(isTucked && wanted)
      return undefined
    }
    if (!isOut) return undefined
    const hiding = setTimeout(() => { setOut(false) }, HEAD_HIDE_AFTER_MS)
    return () => { clearTimeout(hiding) }
  }, [isTucked, wanted, isOut])
  return isTucked && isOut
}
