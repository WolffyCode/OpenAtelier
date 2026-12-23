/**
 * Making the dialog larger and smaller by its right edge, its bottom edge and the corner between them.
 * @module
 */
import { useState, type CSSProperties, type PointerEvent, type RefObject } from 'react'
import type { PickerSize } from '../model/memory.ts'

/** What of the dialog is dragged. */
export type DraggedEdge = 'right' | 'bottom' | 'corner'

const SMALLEST = { width: 640, height: 400 } as const
/** Left free around the dialog, both sides together. */
const MARGIN = 40
/** The dialog is in the middle, so it grows on both sides. */
const GROWTH = 2
const PERCENT = 100

function partOf(pixels: number, smallest: number, window: number): number {
  return Math.min(Math.max(pixels, smallest), window - MARGIN) / window
}

/**
 * Let the dialog be dragged.
 * @param dialog - the dialog.
 * @param kept - the size chosen before.
 * @param keep - takes the size it is left at.
 * @returns its style, and what begins a drag.
 */
export function useResizing(dialog: RefObject<HTMLElement | null>, kept: PickerSize | undefined, keep: (size: PickerSize) => void): {
  readonly style: CSSProperties
  readonly begin: (edge: DraggedEdge, event: PointerEvent<HTMLElement>) => void
} {
  const [dragged, setDragged] = useState<PickerSize>()
  const begin = (edge: DraggedEdge, event: PointerEvent<HTMLElement>): void => {
    const box = dialog.current?.getBoundingClientRect()
    if (box === undefined || event.button !== 0) return
    event.preventDefault()
    const handle = event.currentTarget
    const [startX, startY] = [event.clientX, event.clientY]
    let size: PickerSize | undefined
    const move = ({ clientX, clientY }: globalThis.PointerEvent): void => {
      const width = edge === 'bottom' ? box.width : box.width + (clientX - startX) * GROWTH
      const height = edge === 'right' ? box.height : box.height + (clientY - startY) * GROWTH
      size = { width: partOf(width, SMALLEST.width, window.innerWidth), height: partOf(height, SMALLEST.height, window.innerHeight) }
      setDragged(size)
    }
    const end = (): void => {
      handle.removeEventListener('pointermove', move)
      setDragged(undefined)
      if (size !== undefined) keep(size)
    }
    handle.setPointerCapture(event.pointerId)
    handle.addEventListener('pointermove', move)
    handle.addEventListener('lostpointercapture', end, { once: true })
  }
  const size = dragged ?? kept
  const style = size === undefined ? {} : {
    '--picker-width': `${String(size.width * PERCENT)}vw`, '--picker-height': `${String(size.height * PERCENT)}vh`,
  } as CSSProperties
  return { style, begin }
}
