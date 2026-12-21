/** Read a Host observable in a component, subscribing for as long as the component shows it. */
import { useCallback, useSyncExternalStore } from 'react'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'

/**
 * Follow an observable from a component.
 * @param source - the observable; a new one resubscribes.
 * @returns its current value.
 */
export function useObserved<T>(source: HostObservable<T>): T
/**
 * Follow only the part of an observable a component draws: the component then redraws only
 * when that part changes (0313 审查 1.6: every card read the whole merge preview, file drop, menu opener… and every card
 * redrew whenever one of them changed for any card).
 * @param source - the observable; a new one resubscribes.
 * @param select - the part drawn; it must give an equal value (a primitive, or an object of the observable's own) while
 * that part is unchanged.
 * @returns the part selected.
 */
export function useObserved<T, Part>(source: HostObservable<T>, select: (value: T) => Part): Part
export function useObserved<T, Part>(source: HostObservable<T>, select?: (value: T) => Part): T | Part {
  const subscribe = useCallback((listener: () => void) => source.subscribe(listener), [source])
  const read = (): T | Part => {
    const value = source.getSnapshot()
    return select === undefined ? value : select(value)
  }
  return useSyncExternalStore(subscribe, read)
}
