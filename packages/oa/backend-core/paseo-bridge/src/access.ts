import type { PaseoConnection, PaseoRuntime } from '@openatelier/paseo-service-runtime'

/** A caller ending its wait must not cancel startup for other callers. */
export async function untilEnded<T>(signal: AbortSignal, operation: () => Promise<T>): Promise<T> {
  signal.throwIfAborted()
  const ended = Promise.withResolvers<never>()
  // Paseo rejects submitted requests before reporting the disconnect, but the native
  // promise chains still have to settle. Only an unanswered operation needs the fallback.
  let fallback: ReturnType<typeof setImmediate> | undefined
  const abort = () => { fallback = setImmediate(() => ended.reject(signal.reason)) }
  signal.addEventListener('abort', abort, { once: true })
  try {
    return await Promise.race([operation(), ended.promise])
  } finally {
    signal.removeEventListener('abort', abort)
    if (fallback) clearImmediate(fallback)
  }
}

/** Start warming the service without making the gateway or the layout wait for it. */
export function connections(runtime: PaseoRuntime, lifetime: AbortSignal) {
  // Keep the original startup failure for the first waiting call, even if no page has connected yet.
  const start = runtime.connect().then(connection => ({ connection }), error => ({ error }))
  let opening: typeof start | undefined = start
  return async function acquire(signal: AbortSignal = lifetime): Promise<PaseoConnection> {
    signal.throwIfAborted()
    if (opening) {
      const initial = opening
      const result = await untilEnded(signal, () => initial)
      opening = undefined
      if ('error' in result) throw result.error
      if (!result.connection.ended.aborted) return result.connection
    }
    return runtime.connect(signal)
  }
}
