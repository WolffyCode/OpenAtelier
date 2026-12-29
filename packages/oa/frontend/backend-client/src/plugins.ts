import { apiWire, parseCatalog, type Json, type PluginCatalog } from '@openatelier/contracts-plugin'
import {
  BackendError, directArguments, PluginFeed, pluginRequest, restoreError,
  type CapabilityTable, type PluginClient, type PluginRequest, type PluginReply,
} from '@openatelier/contracts-backend'

type Listener = {
  stream: boolean
  next(value: unknown): void
  finish(error?: Error): void
}

export function pluginChannel(send: (frame: PluginRequest) => void, streams: Pick<PluginClient, 'subscribe' | 'connect'>, table: CapabilityTable) {
  const listeners = new Map<string, Listener>()
  let counter = 0
  function key() {
    return 'p' + ++counter
  }

  async function call(id?: string, input?: unknown, pluginId?: string): Promise<unknown> {
    const token = key()
    if (id === undefined) send({ type: apiWire.list, key: token })
    else {
      const row = table[id]
      const args = row?.kind === 'pass' ? directArguments(row, input) : input === undefined ? {} : input
      send(pluginRequest({ type: apiWire.invoke, key: token, id, input: args, pluginId }))
    }
    return new Promise((resolve, reject) => {
      listeners.set(token, {
        stream: false, next: resolve,
        finish(error) { reject(error ?? new BackendError('oa:error.invalid')) },
      })
    })
  }

  function changes() {
    const token = key()
    const feed = new PluginFeed<PluginCatalog>(() => {
      if (!listeners.delete(token)) return
      send({ type: apiWire.release, key: token })
    }, 'ordered')
    send({ type: apiWire.changes, key: token })
    listeners.set(token, {
      stream: true,
      next(value) {
        try { feed.push(parseCatalog(value)) } catch { feed.end(new BackendError('oa:error.invalid')) }
      },
      finish: error => feed.end(error),
    })
    return feed
  }

  const client: PluginClient = {
    catalog: async () => parseCatalog(await call()),
    changes,
    invoke: async (id, input, pluginId) => await call(id, input, pluginId) as Json,
    subscribe: streams.subscribe,
    connect: streams.connect,
  }

  function receive(frame: PluginReply) {
    const listener = listeners.get(frame.key)
    if (!listener) return
    if (frame.type === apiWire.end) {
      listeners.delete(frame.key)
      listener.finish(frame.error ? restoreError(frame.error) : undefined)
      return
    }
    if (listener.stream !== (frame.type === apiWire.event) || listener.stream && !Object.hasOwn(frame, 'value')) {
      throw new BackendError('oa:error.invalid')
    }
    if (!listener.stream) listeners.delete(frame.key)
    listener.next(frame.value)
  }

  function close(error: Error) {
    const owned = [...listeners.values()]
    listeners.clear()
    for (const item of owned) item.finish(error)
  }
  return { client, close, receive }
}
