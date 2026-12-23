/** Keeps a press meant for one request from answering the one that takes its place. */
import { useEffect, useState } from 'react'

/** Longer than the two presses of a double click are apart, and than it takes to notice that another request is there. */
export const REQUEST_HANDOVER_MS = 500

/**
 * Tell whether the request shown has only just taken the place of another one, so nothing is taken as its answer yet. A
 * request that follows within the same time after the last one went counts as well, since it stands at the same place.
 * @param requestKey - the request shown, or undefined while none waits.
 * @returns whether it is to be left alone for now; never for one that appears by itself.
 */
export function useRequestHandover(requestKey: string | undefined): boolean {
  const [answerable, setAnswerable] = useState(requestKey)
  const isHandover = answerable !== undefined && answerable !== requestKey
  useEffect(() => {
    if (!isHandover) {
      setAnswerable(requestKey)
      return undefined
    }
    const timer = setTimeout(() => { setAnswerable(requestKey) }, REQUEST_HANDOVER_MS)
    return () => { clearTimeout(timer) }
  }, [requestKey, isHandover])
  return isHandover && requestKey !== undefined
}
