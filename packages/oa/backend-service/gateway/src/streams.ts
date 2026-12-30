import { encode, PluginFeed, remoteError, restoreError, type PluginStream, type Source } from '@openatelier/contracts-backend'
import type { Json } from '@openatelier/contracts-plugin'

export type Subscription = PluginStream<Json> & { ack?(): void }

/**
 * A change while a snapshot is in flight only marks it stale. The reader, not the socket, releases the slot.
 * @param source - Without a snapshot there is nothing to send yet.
 */
export function listen<T extends Json | object>(source: Source<T | undefined>, check: (value: T) => T = value => value) {
  let cancel: (() => void) | undefined
  let ended = false
  let dirty = true
  let pending = false
  let previous: string | undefined
  const stream = new PluginFeed<T>(() => {
    ended = true
    cancel?.()
  }, 'feed')
  function failed(error: unknown) {
    stream.end(error instanceof Error ? error : restoreError(remoteError(error)))
  }
  function snapshot() {
    if (ended || pending || !dirty) return
    dirty = false
    try {
      const current = source.getSnapshot()
      if (current === undefined) return
      const value = check(current)
      const encoded = encode({ value })
      if (encoded === previous) return
      previous = encoded
      pending = true
      stream.push(value)
    } catch (error) { failed(error) }
  }
  function changed() {
    if (dirty || ended) return
    dirty = true
    if (!pending) queueMicrotask(snapshot)
  }
  function ack() {
    if (!pending) return
    pending = false
    snapshot()
  }
  try {
    cancel = source.subscribe(changed, failed)
    if (ended) cancel()
    else snapshot()
  } catch (error) { failed(error) }
  return Object.assign(stream, { ack })
}
