/** Dragging a queued message to another place in the strip. */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent, RefObject } from 'react'
import type { MessageId } from '@deepseek-ai/dsh-llm/types'

/** How far the pointer moves before a press is a drag. */
const DRAG_DISTANCE = 4

/** The row being dragged and where it would land. */
export interface DraggedRow {
  readonly id: MessageId
  /** Distance from its own place, within the rows it may pass. */
  readonly offset: number
  /** Where the line that shows its new place goes, from the top of the list. */
  readonly line: number
}

interface QueueDragOptions {
  readonly listRef: RefObject<HTMLUListElement | null>
  readonly count: number
  /** Rows at the front that keep their place. */
  readonly lockedCount: number
  readonly onDrop: (id: MessageId, to: number) => void
}

/**
 * Drag rows of one height in a list. Escape and a cancelled pointer leave the order as it was.
 * @param options - the list, which rows can be passed, and what to do with a new place.
 * @returns the dragged row while there is one, and the handler of a press on a row.
 */
export function useQueueDrag(options: QueueDragOptions): {
  readonly dragged: DraggedRow | undefined
  readonly start: (event: ReactPointerEvent<HTMLLIElement>, id: MessageId, from: number) => void
} {
  const [dragged, setDragged] = useState<DraggedRow>()
  const latest = useRef(options)
  latest.current = options
  const stop = useRef<() => void>(undefined)
  useEffect(() => () => { stop.current?.() }, [])

  const start = useCallback((event: ReactPointerEvent<HTMLLIElement>, id: MessageId, from: number): void => {
    const list = latest.current.listRef.current
    const isOnButton = (event.target as Element).closest('button') !== null
    if (event.button !== 0 || isOnButton || list === null) return
    const row = event.currentTarget
    const { pointerId } = event
    const { offsetHeight: height } = row
    const startY = event.clientY + list.scrollTop
    let to = from
    let isDragging = false
    const follow = (moved: PointerEvent): void => {
      const distance = moved.clientY + list.scrollTop - startY
      if (!isDragging && Math.abs(distance) < DRAG_DISTANCE) return
      if (!isDragging) {
        isDragging = true
        row.setPointerCapture(pointerId)
      }
      const { count, lockedCount } = latest.current
      const offset = Math.max((lockedCount - from) * height, Math.min(distance, (count - 1 - from) * height))
      to = from + Math.round(offset / height)
      setDragged({ id, offset, line: (to > from ? to + 1 : to) * height })
    }
    const finish = (isKept: boolean): void => {
      stop.current?.()
      if (isKept && isDragging && to !== from) latest.current.onDrop(id, to)
    }
    const drop = (): void => { finish(true) }
    const cancel = (): void => { finish(false) }
    const escape = (pressed: KeyboardEvent): void => {
      if (pressed.key !== 'Escape' || !isDragging) return
      pressed.preventDefault()
      pressed.stopPropagation()
      cancel()
    }
    window.addEventListener('pointermove', follow)
    window.addEventListener('pointerup', drop)
    window.addEventListener('pointercancel', cancel)
    window.addEventListener('keydown', escape, true)
    stop.current = () => {
      stop.current = undefined
      window.removeEventListener('pointermove', follow)
      window.removeEventListener('pointerup', drop)
      window.removeEventListener('pointercancel', cancel)
      window.removeEventListener('keydown', escape, true)
      setDragged(undefined)
    }
  }, [])
  return { dragged, start }
}
