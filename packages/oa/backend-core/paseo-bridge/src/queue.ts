import type { QueueSnapshot, Source } from '@openatelier/contracts-backend'
import { PaseoRuntimeError, type PaseoConnection } from '@openatelier/paseo-service-runtime'

/**
 * Paseo's own queue object, one per agent and connection. The first subscriber opens it, the last one closes it, and a
 * retry reaches the same one.
 * @returns A source without a snapshot until the connection is there. An unexpected loss ends it.
 * A planned replacement keeps the reader.
 */
export function openQueue(acquire: (signal: AbortSignal) => Promise<PaseoConnection>, agentId: string): Source<QueueSnapshot | undefined> {
  let queue: ReturnType<PaseoConnection['client']['agentQueue']> | undefined
  return {
    getSnapshot: () => queue?.getSnapshot(),
    subscribe(changed, failed) {
      const reading = new AbortController()
      const { signal } = reading
      async function open() {
        const { client, ended } = await acquire(signal)
        signal.throwIfAborted()
        ended.throwIfAborted()
        queue = client.agentQueue(agentId)
        const off = queue.subscribe(changed)
        signal.addEventListener('abort', off, { once: true })
        ended.addEventListener('abort', () => {
          if (signal.aborted) return
          const reason = ended.reason
          if (!(reason instanceof PaseoRuntimeError && reason.code === 'oa:runtime.replaced')) return failed(reason)
          signal.removeEventListener('abort', off)
          off()
          queue = undefined
          follow()
        }, { signal, once: true })
        changed()
      }
      function follow() {
        void open().catch((error) => { if (!signal.aborted) failed(error) })
      }
      follow()
      return () => {
        reading.abort()
        queue = undefined
      }
    },
  }
}
