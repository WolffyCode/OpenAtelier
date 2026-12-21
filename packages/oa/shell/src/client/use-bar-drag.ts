/** Pointer capture and preview geometry; placement is owned by the chooser model. @module */
import { useEffect, useRef, useState, type PointerEvent } from 'react'
import type { BarChooserModel } from './bar-chooser-model.ts'
import { previewHit } from './bar-preview-geometry.ts'

const DRAG_PX = 4
const GHOST_OFFSET = 22
interface Press {
  readonly id: string
  readonly pointer: number
  readonly x: number
  readonly y: number
  moving: boolean
}

/**
 * @param model - the open dialog's editor.
 * @returns event bindings, cursor and insertion indicator.
 */
export function useBarDrag(model: BarChooserModel) {
  const press = useRef<Press | undefined>(undefined)
  const frame = useRef(0)
  const suppress = useRef(false)
  const [indicator, show] = useState({ left: 0, top: 0, line: 0 })
  function clear() {
    cancelAnimationFrame(frame.current)
    press.current = undefined
  }
  useEffect(() => {
    const release = model.state.subscribe(() => {
      if (model.state.getSnapshot().kind === 'idle') clear()
    })
    return () => {
      clear()
      release()
    }
  }, [model])

  function track(root: HTMLElement, current: Press, x: number, y: number) {
    cancelAnimationFrame(frame.current)
    const hit = previewHit(root, x, y, current.id)
    model.over(current.pointer, hit?.spot)
    show({ left: x - GHOST_OFFSET, top: y - GHOST_OFFSET, line: hit?.line ?? 0 })
    if (!hit?.scroll) return
    const zone = hit.zone
    const previous = zone.scrollLeft + zone.scrollTop
    zone.scrollBy(hit.scroll, hit.scroll)
    if (zone.scrollLeft + zone.scrollTop !== previous) {
      frame.current = requestAnimationFrame(() => { track(root, current, x, y) })
    }
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || !event.isPrimary) return
    suppress.current = false
    const button = (event.target as Element).closest<HTMLElement>('[data-button]')
    const id = button?.dataset.button
    if (!id) return
    press.current = { id, pointer: event.pointerId, x: event.clientX, y: event.clientY, moving: false }
    button.setPointerCapture(event.pointerId)
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const current = press.current
    if (!current || current.pointer !== event.pointerId) return
    if (!current.moving) {
      if (Math.hypot(event.clientX - current.x, event.clientY - current.y) < DRAG_PX) return
      current.moving = true
      suppress.current = true
      model.begin(current.id, current.pointer)
    }
    track(event.currentTarget, current, event.clientX, event.clientY)
  }

  function onPointerUp(event: PointerEvent<HTMLDivElement>) {
    const current = press.current
    if (!current || current.pointer !== event.pointerId) return
    if (current.moving) {
      const hit = previewHit(event.currentTarget, event.clientX, event.clientY, current.id)
      model.over(current.pointer, hit?.spot)
      model.drop(current.pointer)
    }
    clear()
  }

  function interrupt(event: PointerEvent<HTMLDivElement>) {
    if (press.current?.pointer !== event.pointerId) return
    if (press.current.moving) model.cancel()
    clear()
  }
  return {
    indicator,
    handlers: {
      onPointerDown, onPointerMove, onPointerUp, onPointerCancel: interrupt, onLostPointerCapture: interrupt,
      onClickCapture(event: React.MouseEvent<HTMLDivElement>) {
        if (suppress.current && event.detail !== 0) {
          suppress.current = false
          event.stopPropagation()
        }
      },
    },
  }
}
