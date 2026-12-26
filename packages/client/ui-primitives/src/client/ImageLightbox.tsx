import type { HTMLAttributes } from 'react'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { IconCloseOutlineRegular, IconRefreshOutlineRegular, IconZoomInOutlineRegular, IconZoomOutOutlineRegular } from './icons/index.tsx'
import { menuPopupSelector } from './useModalLayer.ts'
import css from './ImageLightbox.module.css'

/** Lightbox strings the owner resolves from its own locale namespace. */
export interface ImageLightboxLabels {
  /** Accessible name of the preview dialog. */
  dialog: string
  /** Accessible label of the close control. */
  close: string
  zoom?: { in: string; out: string; reset: string }
}

/**
 * Document-level original-image preview opened by clicking a thumbnail.
 * Closes on Escape, backdrop press, or the close control, and restores focus
 * to the opener on unmount. Rendered through a body portal: an opener inside
 * a transformed or filtered ancestor would otherwise trap the fixed backdrop
 * in that ancestor's box instead of covering the viewport.
 *
 * @param props.src - the original image URL.
 * @param props.alt - the image's alt text.
 * @param props.labels - dialog and close-control strings.
 * @param props.contextMenuProps - optional original-image gesture bindings.
 * @param props.onClose - dismiss callback owned by the opener.
 * @returns the modal preview dialog.
 */
export function ImageLightbox({ src, alt, labels, onClose, contextMenuProps }: {
  src: string
  alt: string
  labels: ImageLightboxLabels
  onClose: () => void
  contextMenuProps?: Pick<HTMLAttributes<HTMLElement>, 'onContextMenu' | 'onKeyDown' | 'tabIndex'> | undefined
}) {
  const stage = useRef<HTMLDivElement>(null)
  const [view, setView] = useState({ scale: 1, x: 0, y: 0 })
  const [ratio, setRatio] = useState(1)
  const drag = useRef<{ x: number; y: number } | undefined>(undefined)
  const zoom = (factor: number, x = 0, y = 0) => {
    setView((old) => {
      const scale = Math.max(0.25, Math.min(8, old.scale * factor))
      return { scale, x: x + (old.x - x) * scale / old.scale, y: y + (old.y - y) * scale / old.scale }
    })
  }
  useEffect(() => {
    const node = stage.current
    if (!node) return
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return
      event.preventDefault()
      event.stopPropagation()
      const box = node.getBoundingClientRect()
      zoom(Math.min(1.25, Math.max(0.8, Math.exp(-event.deltaY * 0.01))),
        event.clientX - box.x - box.width / 2, event.clientY - box.y - box.height / 2)
    }
    node.addEventListener('wheel', wheel, { passive: false })
    return () => { node.removeEventListener('wheel', wheel) }
  }, [])
  const closeRef = useRef<HTMLButtonElement | null>(null)
  const restoreRef = useRef<HTMLElement | null>(null)

  useEffect(() => {
    restoreRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    closeRef.current?.focus()
    const onKeyDown = (event: globalThis.KeyboardEvent): void => {
      // A portaled image menu owns Escape and Tab until it returns focus.
      if (event.defaultPrevented || document.activeElement?.closest(menuPopupSelector)) return
      if (event.key === 'Escape') { event.stopPropagation(); onClose() }
      if (event.key === 'Tab') {
        const buttons = Array.from(stage.current?.querySelectorAll('button:enabled') ?? [])
        const index = buttons.findIndex(button => button === document.activeElement)
        event.preventDefault()
        const next = (index + (event.shiftKey ? -1 : 1) + buttons.length) % buttons.length
        const button = buttons[next]
        if (button instanceof HTMLElement) button.focus()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      restoreRef.current?.focus()
    }
  }, [onClose])

  return createPortal(
    <div
      className={css.backdrop}
      role="dialog"
      aria-modal="true"
      aria-label={labels.dialog}
    >
      <div ref={stage} className={css.stage}>
        <div className={css.mask} aria-hidden="true" onMouseDown={onClose} />
        <img className={css.image} src={src} alt={alt} {...contextMenuProps} draggable={false}
          onLoad={({ currentTarget }) => { setRatio(currentTarget.naturalWidth / currentTarget.naturalHeight) }}
          style={{
            width: `min(100%, 960px, calc(min(100cqh, 640px) * ${ratio}))`,
            transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`,
          }}
          onPointerDown={(event) => {
            if (event.button !== 0) return
            drag.current = { x: event.clientX - view.x, y: event.clientY - view.y }
            event.currentTarget.setPointerCapture(event.pointerId)
          }}
          onPointerMove={({ clientX, clientY }) => {
            const start = drag.current
            if (start) setView(old => ({ ...old, x: clientX - start.x, y: clientY - start.y }))
          }}
          onLostPointerCapture={() => { drag.current = undefined }}
        />
        {labels.zoom && <div className={css.tools}>
          <button type="button" title={labels.zoom.out} disabled={view.scale <= 0.25} onClick={() => { zoom(0.8) }}>
            <IconZoomOutOutlineRegular size={18} />
          </button>
          <button type="button" title={labels.zoom.reset} onClick={() => { setView({ scale: 1, x: 0, y: 0 }) }}>
            <IconRefreshOutlineRegular size={16} />
          </button>
          <button type="button" title={labels.zoom.in} disabled={view.scale >= 8} onClick={() => { zoom(1.25) }}>
            <IconZoomInOutlineRegular size={18} />
          </button>
        </div>}
        <button ref={closeRef} type="button" className={css.close} aria-label={labels.close} onClick={onClose}>
          <IconCloseOutlineRegular size={16} />
        </button>
      </div>
    </div>,
    document.body,
  )
}
