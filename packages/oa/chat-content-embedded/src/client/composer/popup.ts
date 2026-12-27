/** Keep one card's transient menus inside the local Escape layer. */
import { useEffect, useEffectEvent, useLayoutEffect, type RefObject } from 'react'

/**
 * Dismiss on a press outside or Escape, returning keyboard focus to the opener.
 * @param root - the control and its popup.
 * @param open - whether the popup is shown.
 * @param close - the owner's dismiss action.
 * @param returnFocus - alternate keyboard focus target on Escape.
 */
export function usePopup(root: RefObject<HTMLElement | null>, open: boolean, close: () => void, returnFocus?: () => void) {
  const dismiss = useEffectEvent(close)
  const restore = useEffectEvent(() => {
    if (returnFocus) returnFocus()
    else root.current?.querySelector<HTMLElement>('[aria-expanded=true]')?.focus({ preventScroll: true })
  })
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
      restore()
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

/** Between a popup and what it opens from, and the card's edge. */
const GAP = 8

/**
 * Keep a popup that opens upwards inside its card, whatever it holds. The style sheet limits it to `--popup-room`.
 * @param popup - the open popup, placed on what it opens from.
 */
export function useRoomInCard(popup: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const panel = popup.current
    const anchor = panel?.offsetParent
    const viewport = panel?.closest('[data-conversation-scroll]')
    if (!panel || !viewport || !(anchor instanceof HTMLElement)) return
    const place = () => {
      const rect = anchor.getBoundingClientRect()
      const scale = rect.height / anchor.offsetHeight
      const bounds = viewport.getBoundingClientRect()
      const centered = panel.hasAttribute('data-align-end')
      if (centered) {
        const min = (rect.right - bounds.right) / scale + GAP
        const max = (rect.right - bounds.left) / scale - panel.offsetWidth - GAP
        panel.style.right = String(Math.max(min, Math.min(0, max))) + 'px'
      }
      panel.style.setProperty('--popup-room', String(bounds.height / scale - 2 * GAP) + 'px')
      // With too little room above, the popup covers what it opens from rather than being cut off.
      const above = (rect.top - bounds.top) / scale - GAP
      panel.style.bottom = `calc(100% + ${String(Math.min(GAP, above - panel.offsetHeight))}px)`
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(panel)
    observer.observe(viewport)
    observer.observe(anchor)
    return () => { observer.disconnect() }
  }, [popup])
}
