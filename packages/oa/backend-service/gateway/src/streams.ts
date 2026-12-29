import { BackendError, PluginFeed, publicError, type Open, type Source } from '@openatelier/contracts-backend'
import type { ApiDeclaration, Json } from '@openatelier/contracts-plugin'

export type Binding =
  | { api: ApiDeclaration & { type: 'call' }; kind: 'own'; call(input: Json): Promise<Json> | Json }
  | { api: ApiDeclaration & { type: 'subscribe' }; kind: 'feed'; source(input: Json): Source<Json> }
  | { api: ApiDeclaration & { type: 'duplex' }; kind: 'duplex'; open: Open<Json, Json, Json> }

/** Subscribe before reading. A synchronous failure may precede the cancellation handle. */
export function listen(source: Source<Json>) {
  let cancel: (() => void) | undefined
  let ended = false
  let queued = false
  const stream = new PluginFeed<Json>(() => {
    ended = true
    cancel?.()
  }, 'feed')
  function failed(error: unknown) {
    const { code, message } = publicError(error)
    stream.end(new BackendError(code, message))
  }
  function snapshot() {
    queued = false
    if (ended) return
    try { stream.push(source.getSnapshot()) } catch (error) { failed(error) }
  }
  function changed() {
    if (queued || ended) return
    queued = true
    queueMicrotask(snapshot)
  }
  try {
    cancel = source.subscribe(changed, failed)
    if (ended) cancel()
    else snapshot()
  } catch (error) { failed(error) }
  return stream
}
