/** One lease per connection generation for a long-lived stream. */
import { randomUUID } from 'node:crypto'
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
 * awaited value is only handed out by a `take` that checks as it is used, and what a request hands out is checked
 * where it is handed out (`Moment`, `outlet`, `withLease`).
 */
export class Guard<C> {
  private readonly stakes = new Set<Stake>()
  private readonly ends = new Map<string, (isLive: boolean) => Promise<unknown>>()
  /** Names the request to the daemon's side, the same on every rerun of it. */
  readonly id = randomUUID()
  private wrote = false

  /** @param lease Connection the request runs on.
   * @param signal Caller cancellation.
   */
  constructor(readonly lease: Lease<C>, private readonly signal: AbortSignal) {}

  /** Whether the daemon has been given a write: from then on the request reports what happened, not what holds now. */
  get hasWritten(): boolean {
    return this.wrote
  }

  /** @param key Names the step, which is done once however often it is asked for.
   * @param end Done once the request is over, whatever its outcome, with its connection and whether anything may still go
   * out on it: not for a caller that left or on a connection that is gone.
   */
  atEnd(key: string, end: (client: C, isLive: boolean) => Promise<unknown>): void {
    this.ends.set(key, isLive => end(this.lease.client, isLive))
  }

  /** Does what was left for the end of the request. A step that fails is only reported: the request's outcome stands.
   * @param report Where a failed step goes.
   */
  async end(report: (error: unknown) => void): Promise<void> {
    const ends = [...this.ends.values()]
    this.ends.clear()
    const isLive = this.isLive()
    await Promise.all(ends.map(end => end(isLive).catch(report)))
  }

  /** Throws the reason the request may not go on, if there is one. */
  check(): void {
    this.checkConnection()
    for (const stake of this.stakes) {
      if (!stake.isHeld()) {
        throw stake.failure()
      }
    }
  }

  /** @returns Whether the request may go on, for a step that skips rather than fails. */
  isLive(): boolean {
    const isConnected = !this.signal.aborted && !this.lease.lost.aborted
    return isConnected && [...this.stakes].every(stake => stake.isHeld())
  }

  /** For a call whose failure the caller interprets itself: the call goes out only if the check passes.
   * @param call Uses the client at once.
   * @returns What the call returns.
   */
  use<T>(call: (client: C) => T): T {
    this.check()
    return call(this.lease.client)
  }

  /** For a call that hands the daemon something to do. A write that starts a turn goes through the account's permit
   * (account.ts); answers and stops are written by interactions.ts.
   * @param call Starts the write on the client at once.
   * @returns What the call returns.
   */
  write<T>(call: (client: C) => T): T {
    this.check()
    this.wrote = true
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

/**
 * Proof that code runs in the synchronous run that hands a result out, on a connection that was current then. State
 * that changes while a request waits, such as the account's latest answer, is read only with one, so what goes out
 * shows that state as it is when it goes out. A moment must not be kept across an await.
 */
export class Moment {
  readonly #generation: number

  private constructor(generation: number) {
    this.#generation = generation
  }

  /** @param guard The request handing something out.
   * @returns A moment on its connection, or undefined once the request may not go on.
   */
  static of(guard: Guard<unknown>): Moment | undefined {
    return guard.isLive() ? new Moment(guard.lease.generation) : undefined
  }

  /** Connection generation the moment was taken on. */
  get generation(): number {
    return this.#generation
  }
}

/** What a request came to. */
export type Outcome<T> = { readonly value: T } | { readonly error: unknown }

/** A request's outcome where it is handed out. */
export interface Settled<T> {
  readonly outcome: Outcome<T>
  /** Undefined once the connection is lost or the caller has left. */
  readonly moment: Moment | undefined
}

/** @param outcome A request's outcome.
 * @returns Its value.
 * @throws Its failure.
 */
export function valueOf<T>(outcome: Outcome<T>): T {
  if ('error' in outcome) {
    throw outcome.error
  }
  return outcome.value
}

/**
 * The gate every request's outcome passes, in the synchronous run that settles the request:
 * - once the daemon has been given a write, the outcome is a fact and is reported as it happened, whatever happened
 *   since (a sent message stays accepted, a created agent stays created);
 * - before that, a caller who left gets the abort reason, and a lost connection reads offline, whatever the request
 *   concluded on it;
 * - a failure concluded from something replaced since (a sign-out read before a refresh started) is not the answer:
 *   the request runs again.
 * @param guard The request, absent when no lease was acquired.
 * @param signal Caller cancellation.
 * @param outcome What the request came to.
 * @returns What may be reported, or undefined to run the request again.
 */
function gate<T>(guard: Guard<unknown> | undefined, signal: AbortSignal, outcome: Outcome<T>): Outcome<T> | undefined {
  if (guard?.hasWritten) {
    return outcome
  }
  const failure = 'error' in outcome ? outcome.error : undefined
  if (signal.aborted) {
    return { error: signal.reason }
  }
  const isReportedOffline = failure instanceof ProviderFailure && failure.code === 'offline'
  if (guard?.lease.lost.aborted && !isReportedOffline) {
    return { error: new ProviderFailure('offline', 'The connection to the Paseo daemon was lost', { cause: failure }) }
  }
  if (failure instanceof ProviderFailure && failure.isOutdated()) {
    return undefined
  }
  return outcome
}

/** Runs one request on one lease through its guard, so nothing more is asked of an old connection, and settles it
 * through the gate. The gate and `finish` run in the synchronous run that settles the returned promise, so return
 * the promise as it is: awaiting it in another async function settles that function a microtask or more later.
 * @param runtime Shared private daemon.
 * @param signal Caller cancellation.
 * @param request The request's steps. A request the gate runs again runs on the same guard.
 * @param finish Turns the outcome into the request's result, with a moment to project what the result shows.
 * @returns The request's result.
 */
export async function withLease<C, T, R>(
  runtime: Runtime<C>,
  signal: AbortSignal,
  request: (guard: Guard<C>) => Promise<T>,
  finish: (settled: Settled<T>) => R,
): Promise<R> {
  let guard: Guard<C> | undefined
  // No cap on the reruns: one happens only when a newer account read replaced the one a sign-out rested on, which takes
  // a refresh or a source enabled again in between, so the loop runs as often as the user refreshes and no more.
  for (;;) {
    let outcome: Outcome<T>
    try {
      guard ??= new Guard(await runtime.acquire(signal), signal)
      guard.check()
      outcome = { value: await request(guard) }
    } catch (error) {
      outcome = { error }
    }
    // A step left for the end that cannot be done does no harm the next request does not undo.
    await guard?.end(() => {})
    const reported = gate(guard, signal, outcome)
    if (reported) {
      guard?.lease.release()
      return finish({ outcome: reported, moment: guard && Moment.of(guard) })
    }
  }
}

/** A frame a stream may hand out. It is built where it is handed out, and builds nothing when it may not go out. It
 * may throw the stream's failure instead, which ends the stream.
 */
export type Offer<T> = () => T | undefined

/** @param guard The request handing frames out.
 * @param build Builds the frame, with a moment to project what it shows.
 * @returns An offer that builds nothing once the request may not go on.
 */
export function offerFrom<T>(guard: Guard<unknown>, build: (moment: Moment) => T | undefined): Offer<T> {
  return () => {
    const moment = Moment.of(guard)
    return moment && build(moment)
  }
}

/** A stream's failure goes out like a frame: only while its scope holds. One that comes after the connection was
 * lost or the reader left is dropped, and the stream goes on to say so.
 * @param offers One connection's offers.
 * @param scope The reader and the connection.
 * @yields The offers, then the failure as an offer if they fail.
 */
export async function* scoped<T>(offers: AsyncGenerator<Offer<T>>, scope: AbortSignal): AsyncGenerator<Offer<T>> {
  try {
    yield* offers
  } catch (error) {
    yield () => {
      if (scope.aborted) {
        return undefined
      }
      throw error
    }
  }
}

/**
 * Hands out a stream's frames. Each offer is built in the synchronous run that fulfils the reader's `next()`, so a
 * frame is checked, and shows the state it projects, as it is when the reader is given it. An async generator cannot
 * promise this: its `yield` completes a microtask after the yielded value is computed (ECMA-262 Yield, Await(value)).
 * @param offers The stream's offers, asked for only while a reader waits.
 * @returns The frames, in order.
 */
export function outlet<T>(offers: AsyncGenerator<Offer<T>>): AsyncIterableIterator<T> {
  return new Outlet(offers)
}

class Outlet<T> implements AsyncIterableIterator<T> {
  private readonly readers: PromiseWithResolvers<IteratorResult<T, undefined>>[] = []
  private isPumping = false
  private isFinished = false

  constructor(private readonly offers: AsyncGenerator<Offer<T>>) {}

  [Symbol.asyncIterator](): this {
    return this
  }

  next(): Promise<IteratorResult<T, undefined>> {
    const reader = Promise.withResolvers<IteratorResult<T, undefined>>()
    if (this.isFinished) {
      reader.resolve({ done: true, value: undefined })
      return reader.promise
    }
    this.readers.push(reader)
    if (!this.isPumping) {
      void this.pump()
    }
    return reader.promise
  }

  async return(): Promise<IteratorResult<T, undefined>> {
    this.isFinished = true
    await this.offers.return(undefined)
    this.end()
    return { done: true, value: undefined }
  }

  private async pump(): Promise<void> {
    this.isPumping = true
    // `return` can end the stream while an offer is awaited, so read the flag afresh instead of relying on narrowing.
    const isOpen = () => !this.isFinished
    try {
      while (this.readers.length > 0 && isOpen()) {
        const offer = await this.offers.next()
        if (offer.done) {
          this.isFinished = true
          break
        }
        const frame = offer.value()
        // A reader that returned meanwhile was answered by `return`.
        if (frame !== undefined && isOpen()) {
          this.readers.shift()?.resolve({ done: false, value: frame })
        }
      }
    } catch (error) {
      this.isFinished = true
      this.readers.shift()?.reject(error)
      this.end()
      // An offer that threw left the stream parked at it; returning the stream runs its cleanup.
      await this.offers.return(undefined)
    } finally {
      this.isPumping = false
    }
    this.end()
  }

  /** Answers every waiting reader once the stream has ended. */
  private end(): void {
    if (!this.isFinished) {
      return
    }
    for (const reader of this.readers.splice(0)) {
      reader.resolve({ done: true, value: undefined })
    }
  }
}
