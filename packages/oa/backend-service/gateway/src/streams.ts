import { PluginFeed, remoteError, restoreError, type PluginStream, type QueueSnapshot, type Source } from '@openatelier/contracts-backend'
import type { Json } from '@openatelier/contracts-plugin'

export type Subscription = PluginStream<Json> & { ack?(): void }

export function store(snapshot: QueueSnapshot): Json {
  const { pending, error } = snapshot
  return { ...snapshot, pending: [...pending], error: error && remoteError(error) } as unknown as Json
}

/** A change while a snapshot is in flight only marks it stale. The reader, not the socket, releases the slot. */
export function listen<T>(source: Source<T>, encode: (value: T) => Json) {
  let cancel: (() => void) | undefined
  let ended = false
  let dirty = true
  let pending = false
  let previous: string | undefined
  const stream = new PluginFeed<Json>(() => {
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
      const value = encode(source.getSnapshot())
      const encoded = JSON.stringify(value)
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
