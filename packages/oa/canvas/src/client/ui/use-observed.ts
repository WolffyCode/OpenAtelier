/** Read a Host observable in a component, subscribing for as long as the component shows it. */
import { useCallback, useSyncExternalStore } from 'react'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'

/**
 * Follow an observable from a component.
 * @param source - the observable; a new one resubscribes.
 * @returns its current value.
 */
export function useObserved<T>(source: HostObservable<T>): T {
  const subscribe = useCallback((listener: () => void) => source.subscribe(listener), [source])
  const read = useCallback(() => source.getSnapshot(), [source])
  return useSyncExternalStore(subscribe, read)
}
