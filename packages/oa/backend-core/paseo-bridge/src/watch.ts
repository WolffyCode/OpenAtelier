import { PluginFeed, type PluginStream, type WatchItem } from '@openatelier/contracts-backend'
import { PaseoRuntimeError, type PaseoConnection } from '@openatelier/paseo-service-runtime'

type Client = PaseoConnection['client']
/** Every `observe…` method answers with one of these. */
type Observation = ReturnType<
  Client['observeTimeline'] | Client['observeAgents'] | Client['observeEvents'] | PaseoConnection['observeCreation']
>

/** Each handle owns only its listener, its native subscription and its wait for startup. */
export function watch(acquire: (signal: AbortSignal) => Promise<PaseoConnection>,
  observe: (link: PaseoConnection) => Observation, disposed: () => void, followService = false): PluginStream<WatchItem<unknown>> {
  const lifetime = new AbortController()
  const { signal } = lifetime
  const stopped = Promise.withResolvers<void>()
  const queue = new PluginFeed<WatchItem<unknown>>(() => {
    lifetime.abort()
    stopped.resolve()
  }, 'watch')

  async function run() {
    while (!signal.aborted) {
      const link = await acquire(signal)
      if (signal.aborted) return
      const { ended } = link
      ended.throwIfAborted()
      const disconnected = Promise.withResolvers<void>()
      ended.addEventListener('abort', () => {
        const reason = ended.reason
        if (!followService) queue.end(reason instanceof PaseoRuntimeError && reason.code === 'oa:runtime.replaced' ? undefined : reason)
        disconnected.resolve()
      }, { signal, once: true })
      const native = observe(link)
      try {
        const off = native.subscribe({
          snapshot: value => queue.push({ kind: 'snapshot', value }),
          update: value => queue.push({ kind: 'update', value }),
          error: reason => queue.end(reason as Error),
        })
        try { await Promise.race([stopped.promise, disconnected.promise]) } finally { off() }
      } finally {
        await native.release()
      }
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
