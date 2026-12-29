import { BackendError, PluginFeed, type PluginDuplex } from '@openatelier/contracts-backend'
import type { Json } from '@openatelier/contracts-plugin'

type Channel = { feed: PluginFeed<Json>; opened?(): void; end(error?: BackendError): void }

export function publicStreams(send: (frame: object) => void, allocate: () => string) {
  const active = new Map<string, Channel>()

  function open(method: string, input: unknown, kind: 'feed' | 'duplex') {
    const subscriptionId = allocate()
    const args = input === undefined ? [] : [input]
    send({ type: 'oa:stream.open', method, subscriptionId, args })
    const feed = new PluginFeed<Json>(() => {
      if (active.delete(subscriptionId)) send({ type: 'oa:stream.close', subscriptionId })
    }, kind)
    active.set(subscriptionId, { feed, end: error => feed.end(error) })
    return { subscriptionId, feed }
  }

  function connect(method: string, input?: unknown): PluginDuplex<Json, Json> {
    const { subscriptionId, feed } = open(method, input, 'duplex')
    const ready = Promise.withResolvers<void>()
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
    subscribe: (method: string, input?: unknown) => open(method, input, 'feed').feed,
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
