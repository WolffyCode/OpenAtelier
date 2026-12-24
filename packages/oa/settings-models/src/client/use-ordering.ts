/** Putting cards or rows in an order by dragging their handles, or with the arrow keys on them. @module */
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from 'react'

/** The attribute that tells an entry's id. */
export const ORDER_ID = 'data-order-id'

const STEPS: Readonly<Record<string, number>> = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }

/** What an entry's handle needs. */
export interface OrderHandle {
  readonly onPointerDown: (event: PointerEvent<HTMLElement>) => void
  readonly onKeyDown: (event: KeyboardEvent<HTMLElement>) => void
}

/** The entries as they are shown now, and the handle of each. */
export interface Ordering {
  readonly ids: readonly string[]
  readonly draggedId: string | undefined
  readonly handle: (id: string) => OrderHandle
}

function movedTo(ids: readonly string[], id: string, place: number): readonly string[] {
  return ids.filter(other => other !== id).toSpliced(place, 0, id)
}

/** The entry of the list under the pointer; the dragged one stays in the list, so it is found as well. */
function entryAt(list: HTMLElement, x: number, y: number): string | undefined {
  for (const entry of list.querySelectorAll<HTMLElement>(`[${ORDER_ID}]`)) {
    const { left, right, top, bottom } = entry.getBoundingClientRect()
    if (x >= left && x <= right && y >= top && y <= bottom) return entry.getAttribute(ORDER_ID) ?? undefined
  }
  return undefined
}

/**
 * Let the user order entries.
 * @param list - the element that holds them, each marked with {@link ORDER_ID}.
 * @param given - their ids in the order kept.
 * @param keep - keeps a new order, once the user lets go.
 * @returns the order to draw and the handles.
 */
export function useOrdering(
  list: RefObject<HTMLElement | null>, given: readonly string[], keep: (ids: readonly string[]) => void,
): Ordering {
  const [dragging, setDragging] = useState<{ readonly id: string; readonly ids: readonly string[] }>()
  const latest = useRef({ dragging, keep })
  useEffect(() => { latest.current = { dragging, keep } })
  const isDragging = dragging !== undefined
  useEffect(() => {
    if (!isDragging) return undefined
    const move = (event: globalThis.PointerEvent): void => {
      const { dragging: held } = latest.current
      const over = list.current === null ? undefined : entryAt(list.current, event.clientX, event.clientY)
      if (held === undefined || over === undefined || over === held.id) return
      setDragging({ id: held.id, ids: movedTo(held.ids, held.id, held.ids.indexOf(over)) })
    }
    const finish = (isKept: boolean) => (): void => {
      const { dragging: held, keep: store } = latest.current
      setDragging(undefined)
      if (isKept && held !== undefined) store(held.ids)
    }
    const [drop, cancel] = [finish(true), finish(false)]
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', drop)
    window.addEventListener('pointercancel', cancel)
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', drop)
      window.removeEventListener('pointercancel', cancel)
    }
  }, [isDragging, list])
  const ids = dragging?.ids ?? given
  const handle = useCallback((id: string): OrderHandle => ({
    onPointerDown: (event) => {
      if (event.button !== 0) return
      event.preventDefault()
      event.currentTarget.focus()
      setDragging({ id, ids: given })
    },
    onKeyDown: (event) => {
      const step = STEPS[event.key]
      const place = given.indexOf(id) + (step ?? 0)
      if (step === undefined || place < 0 || place >= given.length) return
      event.preventDefault()
      event.stopPropagation()
      keep(movedTo(given, id, place))
    },
  }), [given, keep])
  return { ids, draggedId: dragging?.id, handle }
}
