import { apiWire, parseCatalog, type Json, type PluginCatalog } from '@openatelier/contracts-plugin'
import { BackendError, PluginFeed, pluginRequest, type PluginClient, type PluginRequest, type PluginReply } from '@openatelier/contracts-backend'

type Listener = {
  stream: boolean
  next(value: unknown): void
  finish(error?: BackendError): void
}

export function pluginChannel(send: (frame: PluginRequest) => void, streams: Pick<PluginClient, 'subscribe' | 'connect'>) {
  const listeners = new Map<string, Listener>()
  let counter = 0
  function key() {
    return 'p' + ++counter
  }

  async function call(id?: string, input?: unknown, pluginId?: string): Promise<unknown> {
    const token = key()
    send(id === undefined ? { type: apiWire.list, key: token } : pluginRequest({ type: apiWire.invoke, key: token, id, input, pluginId }))
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        listeners.delete(token)
        reject(new BackendError(id === undefined ? 'oa:error.timeout' : 'oa:error.unconfirmed'))
      }, 60_000)
      listeners.set(token, {
        stream: false,
        next(value) { clearTimeout(timeout); resolve(value) },
        finish(error) {
          clearTimeout(timeout)
          reject(error ?? new BackendError(id === undefined ? 'oa:error.offline' : 'oa:error.unconfirmed'))
        },
      })
    })
  }

  function stream<T>(parse: (value: unknown) => T, id?: string, input?: unknown, pluginId?: string) {
    const token = key()
    const feed = new PluginFeed<T>(() => {
      if (!listeners.delete(token)) return
      try { send({ type: apiWire.release, key: token }) } catch { /* The peer releases streams on disconnect. */ }
    })
    send(id === undefined ? { type: apiWire.changes, key: token }
      : pluginRequest({ type: apiWire.subscribe, key: token, id, input, pluginId }))
    listeners.set(token, {
      stream: true,
      next(value) {
        try { feed.push(parse(value)) } catch { feed.end(new BackendError('oa:error.invalid')) }
      },
      finish: error => feed.end(error),
    })
    return feed
  }

  const client: PluginClient = {
    catalog: async () => parseCatalog(await call()),
    changes: () => stream<PluginCatalog>(parseCatalog),
    invoke: async (id, input, pluginId) => await call(id, input, pluginId) as Json,
    subscribe: (id, input, pluginId) => id.startsWith('oa:user.')
      ? stream(value => value as Json, id, input ?? {}, pluginId) : streams.subscribe(id, input, pluginId),
    connect: streams.connect,
  }

  function receive(frame: PluginReply) {
    const listener = listeners.get(frame.key)
    if (!listener) return
    if (frame.type === apiWire.end) {
      listeners.delete(frame.key)
      listener.finish(frame.error ? new BackendError(frame.error.code, frame.error.message) : undefined)
      return
    }
    if (listener.stream !== (frame.type === apiWire.event) || !Object.hasOwn(frame, 'value')) {
      throw new BackendError('oa:error.invalid')
    }
    if (!listener.stream) listeners.delete(frame.key)
    listener.next(frame.value)
  }

  function close() {
    const owned = [...listeners.values()]
    listeners.clear()
    for (const item of owned) item.finish(item.stream ? new BackendError('oa:error.offline') : undefined)
  }
  return { client, close, receive }
}
