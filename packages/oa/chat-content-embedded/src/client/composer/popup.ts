/** Keep one card's transient menus inside the local Escape layer. */
import { useEffect, useEffectEvent, type RefObject } from 'react'

/**
 * Dismiss on a press outside or Escape, returning keyboard focus to the opener.
 * @param root - the control and its popup.
 * @param open - whether the popup is shown.
 * @param close - the owner's dismiss action.
 */
export function usePopup(root: RefObject<HTMLElement | null>, open: boolean, close: () => void) {
  const dismiss = useEffectEvent(close)
  useEffect(() => {
    const anchor = root.current
    if (!open || !anchor) return
    const doc = anchor.ownerDocument
    function outside(event: Event) {
      if (anchor && !event.composedPath().includes(anchor)) dismiss()
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.isComposing) return
      event.preventDefault()
      event.stopPropagation()
      dismiss()
      anchor?.querySelector<HTMLElement>('[aria-expanded=true]')?.focus({ preventScroll: true })
    }
    doc.addEventListener('pointerdown', outside, true)
    doc.addEventListener('focusin', outside, true)
    doc.addEventListener('keydown', escape, true)
    return () => {
      doc.removeEventListener('pointerdown', outside, true)
      doc.removeEventListener('focusin', outside, true)
      doc.removeEventListener('keydown', escape, true)
    }
  }, [root, open])
}
