/**
 * Follow one press of the pointer that may become a drag (a card header, a card edge, the empty canvas under ⌘).
 *
 * Nothing is captured while the press is still a click: capturing at `pointerdown` retargets that gesture's `pointerup`
 * and `click` to the capturing element, so a click on another card would land on the card that started the press and
 * keep it selected. The element captures the pointer only once it has moved past {@link DRAG_THRESHOLD_PX}, so a real
 * drag keeps its events when the pointer leaves the element, and the capture ends with the press.
 * @module
 */
import type { PointerEvent as ReactPointerEvent } from 'react'
import { DRAG_THRESHOLD_PX } from '../stage.ts'

/** What a followed press reports. */
export interface DragHandlers {
  /**
   * The pointer moved during a drag; called only once the press has passed the threshold.
   * @param dx - screen distance from the press, across.
   * @param dy - screen distance from the press, down.
   * @param event - the move.
   */
  move(dx: number, dy: number, event: PointerEvent): void
  /**
   * The press ended: released, cancelled, its capture lost, or stopped by the caller.
   * @param hasMoved - whether it became a drag.
   * @param dx - last screen distance from the press, across.
   * @param dy - last screen distance from the press, down.
   */
  end(hasMoved: boolean, dx: number, dy: number): void
}

/**
 * Follow a press until it ends.
 * @param event - the `pointerdown`; its current target captures the pointer once the press becomes a drag.
 * @param handlers - what to do on moves and at the end.
 * @param threshold - how far the pointer moves before the press is a drag.
 * @returns a function that stops following now and runs `end`.
 */
export function followDrag(
  event: ReactPointerEvent<HTMLElement>, handlers: DragHandlers, threshold: number = DRAG_THRESHOLD_PX,
): () => void {
  const element = event.currentTarget
  const view = element.ownerDocument.defaultView
  /* v8 ignore next -- an element that receives pointer events is in a document with a window */
  if (view === null) return () => {}
  const { pointerId, clientX: startX, clientY: startY } = event
  let hasMoved = false
  let last = { dx: 0, dy: 0 }
  const isThisPointer = (next: PointerEvent): boolean => next.pointerId === pointerId
  const stop = (): void => {
    view.removeEventListener('pointermove', onMove)
    view.removeEventListener('pointerup', onEnd)
    view.removeEventListener('pointercancel', onEnd)
    element.removeEventListener('lostpointercapture', onEnd)
    if (element.hasPointerCapture(pointerId)) element.releasePointerCapture(pointerId)
    handlers.end(hasMoved, last.dx, last.dy)
  }
  const onMove = (next: PointerEvent): void => {
    if (!isThisPointer(next)) return
    last = { dx: next.clientX - startX, dy: next.clientY - startY }
    if (!hasMoved && Math.hypot(last.dx, last.dy) >= threshold) {
      hasMoved = true
      element.setPointerCapture(pointerId)
    }
    if (hasMoved) handlers.move(last.dx, last.dy, next)
  }
  const onEnd = (next: PointerEvent): void => {
    if (isThisPointer(next)) stop()
  }
  view.addEventListener('pointermove', onMove)
  view.addEventListener('pointerup', onEnd)
  view.addEventListener('pointercancel', onEnd)
  element.addEventListener('lostpointercapture', onEnd)
  return stop
}
