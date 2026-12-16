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

/** A value a request awaited. Taking it checks the request first, at the moment it is used. */
export interface Resumed<T> {
  take(): T
}

/**
 * The only way a request reaches its connection's client. Each use checks, in the same synchronous run as the call
 * it guards, that the caller still waits, that the connection is the one the request started on, and that every stake
 * the request holds (a delivery claim, a shared read) is still its own. Nothing may be awaited between a check and
 * what it guards: an async helper that checks and then returns resumes its caller a microtask later, after which the
 * connection may already be gone. So the client is only handed to a callback that runs right after the check, an
 * awaited value is only handed out by a `take` that checks as it is used, and a request checks again, synchronously,
 * right before it hands over a claim or publishes anything.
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

  /** For a write, or anything whose failure the caller interprets itself: the call goes out only if the check passes.
   * @param call Uses the client at once.
   * @returns What the call returns.
   */
  use<T>(call: (client: C) => T): T {
    this.check()
    return call(this.lease.client)
  }

  /** For a read. A read that failed because the caller left or the connection was lost reports that instead of its
   * transport error.
   * @param read Starts the read on the client at once.
   * @returns The read's value, handed out by `take`, which checks again in the same synchronous run as the use.
   */
  run<T>(read: (client: C) => PromiseLike<T>): Promise<Resumed<T>> {
    return Promise.resolve(this.use(read)).then(
      value => this.resumed(value),
      (error: unknown) => {
        this.checkConnection(error)
        throw error
      },
    )
  }

  /** @param value What a suspension of the request brought back.
   * @returns The value, given out only once the request may still go on.
   */
  resumed<T>(value: T): Resumed<T> {
    return {
      take: () => {
        this.check()
        return value
      },
    }
  }

  /** @param stake What the rest of the request relies on.
   * @returns Stops relying on it.
   */
  hold(stake: Stake): () => void {
    this.stakes.add(stake)
    return () => { this.stakes.delete(stake) }
  }

  /** @param cause Failure of the step, if it failed. */
  private checkConnection(cause?: unknown): void {
    this.signal.throwIfAborted()
    if (this.lease.lost.aborted) {
      throw new ProviderFailure('offline', 'The connection to the Paseo daemon was lost', { cause })
    }
  }
}

/** Runs one request on one lease through its guard, so nothing more is asked of an old connection.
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
