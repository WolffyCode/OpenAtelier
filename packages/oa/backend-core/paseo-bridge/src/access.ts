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
  let opening: Promise<void> | undefined = runtime.start()
  void opening.catch(() => { /* The first caller receives the startup error. */ })
  return async function acquire(owner: AbortSignal, signal: AbortSignal = lifetime): Promise<PaseoConnection> {
    signal.throwIfAborted()
    const start = opening
    if (start) {
      try {
        await untilEnded(signal, () => start)
      } finally {
        if (!signal.aborted) opening = undefined
      }
    }
    return untilEnded(signal, () => runtime.connect(signal, owner))
  }
}
