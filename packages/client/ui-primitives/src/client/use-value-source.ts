/** A render-time value published as a stable observable source. */
import { useEffect, useState } from 'react'
import { createSnapshotStore, type ObservableSnapshot } from '@deepseek-ai/dsh-client-store'

/**
 * Publish a value a component receives during render as one observable source that keeps its identity for the
 * component's lifetime, for APIs that subscribe instead of re-rendering (for example a Session surface's on-screen
 * state). Subscribers hear each change once the render that carries it commits.
 * @param value - the current value.
 * @returns the source; its snapshot is the value of the last committed render.
 */
export function useValueSource<T>(value: T): ObservableSnapshot<T> {
  const [source] = useState(() => createSnapshotStore(value))
  useEffect(() => { source.set(value) }, [source, value])
  return source
}
