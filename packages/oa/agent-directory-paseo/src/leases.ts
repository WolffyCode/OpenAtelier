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

/** Something a request relies on across its suspensions, and the failure to report once it no longer holds. */
export interface Stake {
  readonly isHeld: () => boolean
  readonly failure: () => ProviderFailure
}

/**
 * Every suspension of a request on one lease resumes through its guard. After each await the guard checks that the
 * caller still waits, that the connection is still the one the request started on, and that every stake the request
 * holds (a delivery claim, a shared read) is still its own; otherwise the request stops there. Checking in one place
 * keeps a late answer from acting on state that changed hands while it was awaited.
 */
export class Guard<C> {
  private readonly stakes = new Set<Stake>()

  /** @param lease Connection the request runs on.
   * @param signal Caller cancellation.
   */
  constructor(readonly lease: Lease<C>, private readonly signal: AbortSignal) {}

  /** Throws the reason the request may not go on, if there is one. */
  check(): void {
    this.checkConnection()
    for (const stake of this.stakes) {
      if (!stake.isHeld()) {
        throw stake.failure()
      }
    }
  }

  /** A step that failed because the caller left or the connection was lost reports that instead of its transport
   * error. Any other failure is the caller's to interpret.
   * @param pending One suspension of the request.
   * @returns Its value, once the request may still go on.
   */
  async after<T>(pending: PromiseLike<T>): Promise<T> {
    let value: T
    try {
      value = await pending
    } catch (error) {
      this.checkConnection(error)
      throw error
    }
    this.check()
    return value
  }

  /** @param cause Failure of the step, if it failed. */
  private checkConnection(cause?: unknown): void {
    this.signal.throwIfAborted()
    if (this.lease.lost.aborted) {
      throw new ProviderFailure('offline', 'The connection to the Paseo daemon was lost', { cause })
    }
  }

  /** @param stake What the rest of the request relies on.
   * @returns Stops relying on it.
   */
  hold(stake: Stake): () => void {
    this.stakes.add(stake)
    return () => { this.stakes.delete(stake) }
  }
}

/** Runs one request on one lease, guarded at every suspension, so nothing more is asked of an old connection.
 * @param runtime Shared private daemon.
 * @param signal Caller cancellation.
 * @param request The request's steps.
 * @returns The request's result.
 */
export async function withLease<C, T>(
  runtime: Runtime<C>,
  signal: AbortSignal,
  request: (guard: Guard<C>) => Promise<T>,
): Promise<T> {
  const guard = new Guard(await runtime.acquire(signal), signal)
  try {
    guard.check()
    return await request(guard)
  } finally {
    guard.lease.release()
  }
}
