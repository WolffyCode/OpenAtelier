import { PluginFeed, type TimelineItem, type TimelineWatch } from '@openatelier/contracts-backend'
import type { PaseoConnection } from '@openatelier/paseo-service-runtime'

type Observation = ReturnType<PaseoConnection['client']['observeTimeline']>

/** Each handle owns only its listener, its native subscription and its wait for startup. */
export function watch(acquire: (signal: AbortSignal) => Promise<PaseoConnection>,
  observe: (client: PaseoConnection['client']) => Observation, disposed: () => void): TimelineWatch {
  const lifetime = new AbortController()
  const { signal } = lifetime
  const stopped = Promise.withResolvers<void>()
  const queue = new PluginFeed<TimelineItem>(() => {
    lifetime.abort()
    stopped.resolve()
  }, 'watch')

  async function run() {
    const { client, ended } = await acquire(signal)
    if (signal.aborted) return
    ended.throwIfAborted()
    ended.addEventListener('abort', () => queue.end(ended.reason), { signal })
    const native = observe(client)
    try {
      // subscribe delivers the initial snapshot and each subsequent one. Awaiting ready would duplicate the first.
      const off = native.subscribe({
        snapshot: value => queue.push({ kind: 'snapshot', value }),
        update: value => queue.push({ kind: 'update', value }),
        error: reason => queue.end(reason as Error),
      })
      try { await stopped.promise } finally { off() }
    } finally {
      await native.release()
    }
  }

  const finished = run().catch((error: unknown) => {
    if (signal.aborted && error === signal.reason) return
    if (!signal.aborted) queue.end(error as Error)
    else return { error }
  }).finally(disposed)

  async function release() {
    await queue.release()
    const failure = await finished
    if (failure) throw failure.error
  }
  return {
    release,
    [Symbol.asyncIterator]() {
      const reader = queue[Symbol.asyncIterator]()
      return {
        next: () => reader.next(),
        async return() {
          await release()
          return { value: undefined, done: true }
        },
      }
    },
  }
}
