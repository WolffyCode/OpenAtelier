/** Giving queued messages another order, one change after another. */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { MessageId } from '@deepseek-ai/dsh-llm/types'

/** One change the user made, and the orders on both sides of it. */
interface QueueMove {
  readonly id: MessageId
  readonly order: readonly MessageId[]
  /** Its new place in the order, counted from the first. */
  readonly to: number
  readonly next: readonly MessageId[]
}

interface QueueMovesOptions {
  /** The order the Host has. */
  readonly stored: readonly MessageId[]
  /** Have the Host make one change to the order it has. */
  readonly send: (id: MessageId, order: readonly MessageId[], to: number) => Promise<void>
  /** Say that the Host refused a change. */
  readonly onRefused: () => void
}

function isSameOrder(left: readonly MessageId[], right: readonly MessageId[]): boolean {
  return left.length === right.length && left.every((id, index) => id === right[index])
}

/**
 * Keep the order the user gives while the Host takes over its changes. Each change is sent once the Host has the order
 * the user saw when making it. When the queue changes otherwise or one is refused, the Host's order shows again.
 * @param options - the Host's order and how to change it.
 * @returns the order to show while it is not the Host's yet, and what moves a message.
 */
export function useQueueMoves(options: QueueMovesOptions): {
  readonly order: readonly MessageId[] | undefined
  readonly move: (id: MessageId, target: MessageId) => void
} {
  const { stored, send, onRefused } = options
  const [moves, setMoves] = useState<readonly QueueMove[]>([])
  const sent = useRef<QueueMove>(undefined)
  const [first] = moves

  useEffect(() => {
    if (first === undefined) return
    const isSent = sent.current === first
    if (isSent && isSameOrder(stored, first.next)) {
      setMoves(waiting => waiting.slice(1))
      return
    }
    if (!isSameOrder(stored, first.order)) {
      setMoves([])
      return
    }
    if (isSent) return
    sent.current = first
    send(first.id, first.order, first.to).catch(() => {
      setMoves(waiting => waiting[0] === first ? [] : waiting)
      onRefused()
    })
  }, [first, onRefused, send, stored])

  const move = useCallback((id: MessageId, target: MessageId): void => {
    setMoves((waiting) => {
      const order = waiting.at(-1)?.next ?? stored
      const to = order.indexOf(target)
      if (id === target || to === -1 || !order.includes(id)) return waiting
      const next = order.filter(other => other !== id)
      next.splice(to, 0, id)
      return [...waiting, { id, order, to, next }]
    })
  }, [stored])
  return { order: moves.at(-1)?.next, move }
}
