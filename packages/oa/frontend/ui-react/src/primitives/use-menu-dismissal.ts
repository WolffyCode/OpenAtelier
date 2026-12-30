/** Adapted from DeepSeek Harness (MIT), packages/client/ui-primitives/src/client/Menu.tsx. */
import { useEffect, useRef, type RefObject } from 'react'
import { isBehindModal } from './use-modal-layer.ts'

export interface MenuDismissalOptions {
  readonly isOpen: boolean
  readonly root: RefObject<HTMLElement | null>
  readonly list: RefObject<HTMLElement | null>
  readonly onClose: () => void
  /** After Escape, unless the focus is in another part of the page. */
  readonly giveBack: (isByKeyboard: boolean) => void
}

/** Closes an open menu on Escape, on a press elsewhere, and when what opened it can no longer be used. */
export function useMenuDismissal({ isOpen, root, list, onClose, giveBack }: MenuDismissalOptions) {
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    if (!isOpen) return
    const isInside = (node: Node) => [root, list].some(part => part.current?.contains(node))

    function onPointerDown(event: PointerEvent) {
      if (!isInside(event.target as Node)) close.current()
    }
    /** A press in a frame of another origin is not told to this page. It only takes the focus. */
    function onWindowBlur() {
      if (document.activeElement instanceof HTMLIFrameElement) close.current()
    }
    function onKeyDown(event: KeyboardEvent) {
      const isPlain = !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey
      if (event.key !== 'Escape' || !isPlain || event.isComposing || isBehindModal(root.current)) return
      event.preventDefault()
      event.stopPropagation()
      if (event.repeat) return
      const active = document.activeElement
      const isFocusElsewhere = active !== null && active !== document.body && !isInside(active)
      close.current()
      if (!isFocusElsewhere) giveBack(false)
    }
    function closeIfUnusable() {
      if (root.current?.closest('[inert], [hidden]')) close.current()
    }

    const observer = new MutationObserver(closeIfUnusable)
    observer.observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ['inert', 'hidden'] })
    // Before the page's own handlers: one of them may keep the press or the key to itself.
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('blur', onWindowBlur)
    return () => {
      observer.disconnect()
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('blur', onWindowBlur)
    }
  }, [isOpen, root, list, giveBack])
}
