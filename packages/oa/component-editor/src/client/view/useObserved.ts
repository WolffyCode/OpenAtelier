/**
 * Read an observable value, and draw again when it changes.
 * @module
 */
import { useCallback, useSyncExternalStore } from 'react'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'

/**
 * Subscribe a component to an observable.
 * @param source - the value's source.
 * @returns its snapshot.
 */
export function useObserved<T>(source: HostObservable<T>): T {
  const subscribe = useCallback((listener: () => void) => source.subscribe(listener), [source])
  const getSnapshot = useCallback(() => source.getSnapshot(), [source])
  return useSyncExternalStore(subscribe, getSnapshot)
}
