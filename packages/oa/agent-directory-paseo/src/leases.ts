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
    let lease: Lease<C>
    try {
      lease = await runtime.acquire(signal)
    } catch (error) {
      if (ended()) {
        return
      }
      yield undefined
      await online(runtime, signal, error)
      continue
    }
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
}
