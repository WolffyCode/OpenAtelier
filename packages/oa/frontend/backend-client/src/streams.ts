import {
  BackendError, directArguments, PluginFeed, restoreError,
  type CapabilityTable, type PluginDuplex, type QueueSnapshot, type RemoteError,
} from '@openatelier/contracts-backend'
import type { Json } from '@openatelier/contracts-plugin'

type Channel = {
  feed: PluginFeed<unknown>
  store: boolean
  opened?(): void
  end(error?: Error): void
}

type StoreItem = Omit<QueueSnapshot, 'pending' | 'error'> & { pending: string[]; error: RemoteError | null }

function snapshot(item: StoreItem): QueueSnapshot {
  const { pending, error } = item
  return { ...item, pending: new Set(pending), error: error && restoreError(error) }
}

export function publicStreams(send: (frame: object) => void, allocate: () => string, table: CapabilityTable) {
  const active = new Map<string, Channel>()

  function open(method: string, args: unknown[], delivery: 'watch' | 'ordered', pluginId?: string) {
    const subscriptionId = allocate()
    send({ type: 'oa:stream.open', method, subscriptionId, args, pluginId })
    const feed = new PluginFeed<unknown>(() => {
      if (active.delete(subscriptionId)) send({ type: 'oa:stream.close', subscriptionId })
    }, delivery)
    return { subscriptionId, feed }
  }

  function subscribe(method: string, input?: unknown, pluginId?: string) {
    const row = table[method]
    const args = row?.kind === 'watch' || row?.kind === 'store' ? directArguments(row, input) : input === undefined ? [] : [input]
    const { subscriptionId, feed } = open(method, args, row?.kind === 'watch' ? 'watch' : 'ordered', pluginId)
    active.set(subscriptionId, { feed, store: row?.kind === 'store', end: error => feed.end(error) })
    return {
      release: () => feed.release(),
      [Symbol.asyncIterator]() {
        const reader = feed[Symbol.asyncIterator]()
        return {
          async next() {
            const item = await reader.next()
            if (row?.kind !== 'watch' && !item.done && active.has(subscriptionId)) send({ type: 'oa:stream.ack', subscriptionId })
            return item as IteratorResult<Json>
          },
          return: () => reader.return() as Promise<IteratorResult<Json>>,
        }
      },
    }
  }

  function connect(method: string, input?: unknown, pluginId?: string): PluginDuplex<Json, Json> {
    const { subscriptionId, feed } = open(method, input === undefined ? [] : [input], 'watch', pluginId)
    const ready = Promise.withResolvers<void>()
    // A view may be gone before it awaits opened. Both opened and the reader expose failures.
    void ready.promise.catch(error => feed.end(error))
    let writable = false
    active.set(subscriptionId, {
      feed, store: false,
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
      [Symbol.asyncIterator]: () => feed[Symbol.asyncIterator]() as AsyncIterator<Json>,
    }
  }

  return {
    connect,
    subscribe,
    opened: (id: string) => active.get(id)?.opened?.(),
    item(id: string, item: unknown) {
      const channel = active.get(id)
      if (!channel) return
      channel.feed.push(channel.store ? snapshot(item as StoreItem) : item)
    },
    end(id: string, error?: Error) {
      const channel = active.get(id)
      active.delete(id)
      channel?.end(error)
    },
    close(error: Error) {
      const owned = [...active.values()]
      active.clear()
      for (const channel of owned) channel.end(error)
    },
  }
}
