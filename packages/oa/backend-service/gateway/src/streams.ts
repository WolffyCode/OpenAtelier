import { BackendError, PluginFeed, publicError, type Open, type Source } from '@openatelier/contracts-backend'
import type { ApiDeclaration, Json } from '@openatelier/contracts-plugin'

export type Binding =
  | { api: ApiDeclaration & { type: 'call' }; kind: 'own'; call(input: Json): Promise<Json> | Json }
  | { api: ApiDeclaration & { type: 'subscribe' }; kind: 'feed'; source(input: Json): Source<Json> }
  | { api: ApiDeclaration & { type: 'duplex' }; kind: 'duplex'; open: Open<Json, Json, Json> }

/** A change while a snapshot is in flight only marks it stale. The reader, not the socket, releases the slot. */
export function listen(source: Source<Json>) {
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
    const { code, message } = publicError(error)
    stream.end(new BackendError(code, message))
  }
  function snapshot() {
    if (ended || pending || !dirty) return
    dirty = false
    try {
      const value = source.getSnapshot()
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
