/** Bind independent disclosure state to a Chat seat's reset source. */
import { createContext, useCallback, useState, useSyncExternalStore } from 'react'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { UseDisclosure } from '../contract/slots.ts'

/** A group may contain a disclosure that starts open, while the enclosing Turn still folds normally. */
export const RevealInitialGroup = createContext<(() => void) | undefined>(undefined)

/**
 * Own one disclosure without an external subscription.
 * @param initial - read only when the disclosure mounts.
 * @param version - reset generation; unchanged generations retain local open state.
 * @returns the open state, an explicit setter, and a toggle action.
 */
export function useDisclosure(initial?: () => boolean, version = 0): ReturnType<UseDisclosure> {
  const [expandedVersion, setExpandedVersion] = useState<number | 'initial' | null>(() => initial?.() === true ? 'initial' : null)
  const expanded = expandedVersion === 'initial' || expandedVersion === version
  const setExpanded = useCallback((open: boolean) => {
    setExpandedVersion(open ? version : null)
  }, [version])
  const toggle = useCallback(() => {
    setExpandedVersion(previous => previous === 'initial' || previous === version ? null : version)
  }, [version])
  return { expanded, setExpanded, toggle }
}

/**
 * Bind a Hook without subscribing until a component calls it.
 * @param reset - stable source whose version advances when the seat is hidden by its Turn.
 * @returns a Hook with independent open state for each invocation.
 */
export function bindDisclosure(reset: ObservableSnapshot<number>): UseDisclosure {
  const subscribe = (listener: () => void) => reset.subscribe(listener)
  const getSnapshot = () => reset.getSnapshot()
  return function useBoundDisclosure(initial) {
    const version = useSyncExternalStore(subscribe, getSnapshot)
    return useDisclosure(initial, version)
  }
}
