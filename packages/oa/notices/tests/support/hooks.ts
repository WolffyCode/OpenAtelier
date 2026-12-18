/** A store as the hook a slot component is injected with, re-rendering on change as the host's hooks do. */
import { useSyncExternalStore } from 'react'
import type { SnapshotStore } from '@deepseek-ai/dsh-client-store'

/**
 * @param store - a store.
 * @returns the hook reading it through a selector.
 */
export function hookOf<V>(store: SnapshotStore<V>) {
  return <T,>(select: (value: V) => T): T => select(useSyncExternalStore(store.subscribe, store.getSnapshot))
}
