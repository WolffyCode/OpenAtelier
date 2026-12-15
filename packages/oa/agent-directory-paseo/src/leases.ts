/** One lease per connection generation for a long-lived stream. */
import type { Lease, Runtime } from '@openatelier/paseo-runtime'
import { ProviderFailure } from './failure.ts'

/** Waits until another caller brings the runtime online. Retrying here would relaunch a failing daemon forever.
 * @param runtime Shared private daemon.
 * @param signal Ends the wait quietly.
 * @param cause Failure that made the runtime unavailable.
 */
async function online<C>(runtime: Runtime<C>, signal: AbortSignal, cause: unknown): Promise<void> {
  try {
    for await (const health of runtime.observe(signal)) {
      if (health.state === 'online') {
        return
      }
    }
  } catch (error) {
    if (!signal.aborted) {
      throw new ProviderFailure('offline', 'Paseo runtime stopped reporting health', { cause: [cause, error] })
    }
  }
}

/** Each lease is released when the consumer asks for the next one, when the sequence ends, or as soon as `signal`
 * aborts or the lease is lost, even while the consumer is still holding it. The consumer finishes with a lease when
 * its `lost` signal fires.
 * @param runtime Shared private daemon.
 * @param signal Ends the sequence.
 * @yields A lease, or undefined while the daemon is unavailable.
 */
export async function* leases<C>(runtime: Runtime<C>, signal: AbortSignal): AsyncGenerator<Lease<C> | undefined> {
  // Awaits below can cancel the sequence, so read the flag afresh instead of relying on the loop condition.
  const ended = () => signal.aborted
  while (!ended()) {
    let lease: Lease<C> | undefined
    let failure: unknown
    try {
      lease = await runtime.acquire(signal)
    } catch (error) {
      failure = error
    }
    if (ended()) {
      lease?.release()
      return
    }
    // A lease lost before its first use means the daemon is unavailable, as much as a failed acquisition does.
    if (!lease || lease.lost.aborted) {
      lease?.release()
      yield undefined
      await online(runtime, signal, failure ?? new ProviderFailure('offline', 'The lease was lost before use'))
      continue
    }
    yield* held(lease, signal)
  }
}

/** @param lease Lease the consumer holds.
 * @param signal Ends the sequence.
 * @yields The lease, released when the consumer moves on, the sequence ends, `signal` aborts or the lease is lost.
 */
function* held<C>(lease: Lease<C>, signal: AbortSignal): Generator<Lease<C>> {
  let isReleased = false
  const release = () => {
    if (!isReleased) {
      isReleased = true
      lease.release()
    }
  }
  signal.addEventListener('abort', release, { once: true })
  lease.lost.addEventListener('abort', release, { once: true })
  try {
    yield lease
  } finally {
    signal.removeEventListener('abort', release)
    lease.lost.removeEventListener('abort', release)
    release()
  }
}

/** Checks between the steps of one request. */
export type Current = () => void

/** Runs one request on one lease. Between its steps the request calls `current`, which throws once the caller
 * cancels or the connection is lost, so nothing more is asked of an old connection.
 * @param runtime Shared private daemon.
 * @param signal Caller cancellation.
 * @param request The request's steps.
 * @returns The request's result.
 */
export async function withLease<C, T>(
  runtime: Runtime<C>,
  signal: AbortSignal,
  request: (lease: Lease<C>, current: Current) => Promise<T>,
): Promise<T> {
  const lease = await runtime.acquire(signal)
  const current = () => {
    signal.throwIfAborted()
    if (lease.lost.aborted) {
      throw new ProviderFailure('offline', 'The connection to the Paseo daemon was lost')
    }
  }
  try {
    current()
    return await request(lease, current)
  } finally {
    lease.release()
  }
}
