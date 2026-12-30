import { useEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react'
import type { BarEditorModel } from './bar-editor-model.ts'
import { pictureHit } from './picture-hit.ts'

/** How far the pointer moves before a press becomes a drag. */
const DRAG_THRESHOLD_PX = 4

interface Press { readonly id: string; readonly pointer: number; readonly x: number; readonly y: number; readonly isMoving: boolean }
type EditorPointer = PointerEvent<HTMLDivElement>

/** A press on an icon that moves lifts it. What it does is the model's. */
export function useIconDrag(model: BarEditorModel) {
  const press = useRef<Press>(undefined)
  const swallowsClick = useRef(false)
  /** Where the lifted icon and the line are. */
  const [indicator, setIndicator] = useState({ x: 0, y: 0, line: 0 })
  // A gesture that ended some other way, by Escape or another canvas, ends the press too.
  useEffect(() => model.subscribe(() => {
    if (model.getGesture().kind === 'idle') press.current = undefined
  }), [model])

  function pressOf(event: EditorPointer) { return press.current?.pointer === event.pointerId ? press.current : undefined }
  function interrupt(event: EditorPointer) {
    const current = pressOf(event)
    press.current = undefined
    if (current?.isMoving) model.cancel()
  }
  return {
    indicator,
    handlers: {
      onPointerDown(event: EditorPointer) {
        swallowsClick.current = false
        const id = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-button]')?.dataset.button : undefined
        if (event.button !== 0 || !event.isPrimary || !id) return
        press.current = { id, pointer: event.pointerId, x: event.clientX, y: event.clientY, isMoving: false }
      },
      onPointerMove(event: EditorPointer) {
        const current = pressOf(event)
        if (!current) return
        const { clientX: x, clientY: y } = event
        const hasMoved = Math.hypot(x - current.x, y - current.y) >= DRAG_THRESHOLD_PX
        if (!current.isMoving && !hasMoved) return
        if (!current.isMoving) {
          // Captured by the editor, not the icon: the icon may be drawn anew while it is lifted.
          event.currentTarget.setPointerCapture(event.pointerId)
          swallowsClick.current = true
          model.begin(current.id, current.pointer)
          press.current = { ...current, isMoving: true }
        }
        const hit = pictureHit(event.currentTarget, x, y, current.id)
        model.over(current.pointer, hit?.spot)
        setIndicator({ x, y, line: hit?.line ?? 0 })
      },
      onPointerUp(event: EditorPointer) {
        const current = pressOf(event)
        press.current = undefined
        if (!current?.isMoving) return
        model.over(current.pointer, pictureHit(event.currentTarget, event.clientX, event.clientY, current.id)?.spot)
        model.drop(current.pointer)
      },
      onPointerCancel: interrupt,
      onLostPointerCapture: interrupt,
      /** The click that ends a drag presses nothing. One from the keyboard has no pointer behind it. */
      onClickCapture(event: MouseEvent<HTMLDivElement>) {
        if (!swallowsClick.current || event.detail === 0) return
        swallowsClick.current = false
        event.stopPropagation()
      },
    },
  }
}
