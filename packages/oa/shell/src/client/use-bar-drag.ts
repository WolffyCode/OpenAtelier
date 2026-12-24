/** The pointer of the bar editor: a press on an icon that moves lifts it. What it does is the model's. @module */
import { useEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react'
import type { BarEditorModel } from './bar-editor-model.ts'
import { previewHit } from './bar-preview-geometry.ts'

/** How far the pointer moves before a press becomes a drag. */
const DRAG_THRESHOLD_PX = 4

interface Press {
  readonly id: string
  readonly pointer: number
  readonly x: number
  readonly y: number
  readonly isMoving: boolean
}

/**
 * @param model - the editor.
 * @returns the bindings of the editor's root, and where the lifted icon and the insertion line are.
 */
export function useBarDrag(model: BarEditorModel) {
  const press = useRef<Press | undefined>(undefined)
  const swallowsClick = useRef(false)
  const [indicator, setIndicator] = useState({ x: 0, y: 0, line: 0 })
  // A gesture that ended some other way (Esc, another canvas) ends the press too.
  useEffect(() => model.gesture.subscribe(() => {
    if (model.gesture.getSnapshot().kind === 'idle') press.current = undefined
  }), [model])

  const track = (root: HTMLElement, { id, pointer }: Press, x: number, y: number): void => {
    const hit = previewHit(root, x, y, id)
    model.over(pointer, hit?.spot)
    setIndicator({ x, y, line: hit?.line ?? 0 })
  }
  const pressOf = (event: PointerEvent<HTMLDivElement>): Press | undefined => {
    return press.current?.pointer === event.pointerId ? press.current : undefined
  }
  const interrupt = (event: PointerEvent<HTMLDivElement>): void => {
    const current = pressOf(event)
    press.current = undefined
    if (current?.isMoving === true) model.cancel()
  }
  return {
    indicator,
    handlers: {
      onPointerDown(event: PointerEvent<HTMLDivElement>) {
        swallowsClick.current = false
        const button = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-button]') : null
        const id = button?.dataset.button
        if (event.button !== 0 || !event.isPrimary || button === null || id === undefined) return
        press.current = { id, pointer: event.pointerId, x: event.clientX, y: event.clientY, isMoving: false }
      },
      onPointerMove(event: PointerEvent<HTMLDivElement>) {
        const current = pressOf(event)
        if (current === undefined) return
        const hasMoved = Math.hypot(event.clientX - current.x, event.clientY - current.y) >= DRAG_THRESHOLD_PX
        if (!current.isMoving && !hasMoved) return
        const moving = { ...current, isMoving: true }
        if (!current.isMoving) {
          // Captured by the editor, not the icon: the icon may be drawn anew while it is lifted.
          event.currentTarget.setPointerCapture(event.pointerId)
          swallowsClick.current = true
          model.begin(current.id, current.pointer)
          press.current = moving
        }
        track(event.currentTarget, moving, event.clientX, event.clientY)
      },
      onPointerUp(event: PointerEvent<HTMLDivElement>) {
        const current = pressOf(event)
        press.current = undefined
        if (current?.isMoving !== true) return
        model.over(current.pointer, previewHit(event.currentTarget, event.clientX, event.clientY, current.id)?.spot)
        model.drop(current.pointer)
      },
      onPointerCancel: interrupt,
      onLostPointerCapture: interrupt,
      /** The click that ends a drag presses nothing; one from the keyboard has no pointer behind it. */
      onClickCapture(event: MouseEvent<HTMLDivElement>) {
        if (!swallowsClick.current || event.detail === 0) return
        swallowsClick.current = false
        event.stopPropagation()
      },
    },
  }
}
