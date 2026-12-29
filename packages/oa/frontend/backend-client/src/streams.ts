import { BackendError, PluginFeed, type PluginDuplex } from '@openatelier/contracts-backend'
import type { Json } from '@openatelier/contracts-plugin'

type Channel = { feed: PluginFeed<Json>; opened?(): void; end(error?: BackendError): void }

export function publicStreams(send: (frame: object) => void, allocate: () => string) {
  const active = new Map<string, Channel>()

  function open(method: string, input: unknown, kind: 'feed' | 'duplex', pluginId?: string) {
    const subscriptionId = allocate()
    const args = input === undefined ? [] : [input]
    send({ type: 'oa:stream.open', method, subscriptionId, args, pluginId })
    const feed = new PluginFeed<Json>(() => {
      if (active.delete(subscriptionId)) send({ type: 'oa:stream.close', subscriptionId })
    }, kind)
    active.set(subscriptionId, { feed, end: error => feed.end(error) })
    return { subscriptionId, feed }
  }

  function subscribe(method: string, input?: unknown, pluginId?: string) {
    const { subscriptionId, feed } = open(method, input, 'feed', pluginId)
    return {
      release: () => feed.release(),
      [Symbol.asyncIterator]() {
        const reader = feed[Symbol.asyncIterator]()
        return {
          async next() {
            const item = await reader.next()
            if (!item.done && active.has(subscriptionId)) send({ type: 'oa:stream.ack', subscriptionId })
            return item
          },
          return: () => reader.return(),
        }
      },
    }
  }

  function connect(method: string, input?: unknown, pluginId?: string): PluginDuplex<Json, Json> {
    const { subscriptionId, feed } = open(method, input, 'duplex', pluginId)
    const ready = Promise.withResolvers<void>()
    // The view may be gone before it awaits opened. Both opened and the reader still expose the failure.
    void ready.promise.catch(error => feed.end(error))
    let writable = false
    active.set(subscriptionId, {
      feed,
      opened() {
        writable = true
        ready.resolve()
      },
      end(error) {
        ready.reject(error ?? new BackendError('oa:error.cancelled'))
        feed.end(error)
      },
    })
    return {
      opened: ready.promise,
      send(value) {
        if (!writable || !active.has(subscriptionId)) throw new BackendError('oa:error.conflict')
        send({ type: 'oa:stream.send', subscriptionId, value })
      },
      release() {
        ready.reject(new BackendError('oa:error.cancelled'))
        return feed.release()
      },
      [Symbol.asyncIterator]: () => feed[Symbol.asyncIterator](),
    }
  }

  return {
    connect,
    subscribe,
    opened: (id: string) => active.get(id)?.opened?.(),
    item(id: string, item: unknown) {
      const channel = active.get(id)
      if (!channel) return false
      channel.feed.push(item as Json)
      return true
    },
    end(id: string, error?: BackendError) {
      const channel = active.get(id)
      active.delete(id)
      channel?.end(error)
    },
    close(error: BackendError) {
      const owned = [...active.values()]
      active.clear()
      for (const channel of owned) channel.end(error)
    },
  }
}
