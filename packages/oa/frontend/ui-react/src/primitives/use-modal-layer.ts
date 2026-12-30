/**
 * Which dialog has the keyboard, and where the focus goes when it closes.
 * Adapted from DeepSeek Harness under MIT. See NOTICE.
 */
import { useLayoutEffect, useRef, type RefObject } from 'react'
import { focusWithoutRing } from './focus.ts'
import { observeComposition } from './keyboard-composition.ts'

/** Menus that are open. They move the focus among their own rows. */
export const menuSelector = '[data-oa-menu], [role="menu"]'
/** The control of a dialog that has the focus at first. React's own autoFocus runs before the dialog can note where it was. */
export const MODAL_AUTOFOCUS = 'data-oa-autofocus'

const focusable = 'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), a[href], [tabindex="0"]'
const layers: HTMLElement[] = []

/** Whether another dialog is over the one an element is in, or over what is under every dialog. */
export function isBehindModal(element: HTMLElement | null): boolean {
  const top = layers.at(-1)
  return !!element && !!top && !top.contains(element)
}

/**
 * While a dialog is open and no other is over it, Escape closes it and Tab stays in it. Then the focus returns to where
 * it was.
 */
export function useModalLayer(dialog: RefObject<HTMLElement | null>, onClose: () => void): void {
  const close = useRef(onClose)
  close.current = onClose
  useLayoutEffect(() => {
    const element = dialog.current
    if (!element) return
    const composition = observeComposition(document)
    const previous = document.activeElement
    layers.push(element)
    const initial = element.querySelector<HTMLElement>(`[${MODAL_AUTOFOCUS}]`) ?? element.querySelector<HTMLElement>(focusable) ?? element
    if (!element.contains(previous)) focusWithoutRing(initial)

    function keepTab(event: KeyboardEvent) {
      if (document.activeElement?.closest(menuSelector)) return
      const items = [...element!.querySelectorAll<HTMLElement>(focusable)].filter(item => !item.closest('[inert], [hidden]'))
      const first = items[0] ?? element!
      const last = items.at(-1) ?? element!
      const isAtEnd = document.activeElement === (event.shiftKey ? first : last)
      const isOutside = document.activeElement === element || !element!.contains(document.activeElement)
      if (!isAtEnd && !isOutside) return
      event.preventDefault()
      const next = event.shiftKey ? last : first
      next.focus()
    }
    function keydown(event: KeyboardEvent) {
      const isComposing = composition.guards(event)
      const isTop = layers.at(-1) === element
      const isPlain = !event.ctrlKey && !event.altKey && !event.metaKey
      if (!isTop || !isPlain || isComposing || event.defaultPrevented) return
      if (event.key === 'Tab') return keepTab(event)
      if (event.key !== 'Escape' || event.shiftKey) return
      event.preventDefault()
      if (!event.repeat) close.current()
    }
    document.addEventListener('keydown', keydown)
    return () => {
      composition.dispose()
      document.removeEventListener('keydown', keydown)
      const wasTop = layers.at(-1) === element
      layers.splice(layers.indexOf(element), 1)
      if (!wasTop) return
      const target = previous instanceof HTMLElement && previous.isConnected ? previous : layers.at(-1)
      if (target) focusWithoutRing(target)
    }
  }, [dialog])
}
