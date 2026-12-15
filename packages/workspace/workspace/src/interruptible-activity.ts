/**
 * Registry of interruptible work outside Sessions. Quit inspection, update
 * admission, and Host shutdown consult it in addition to Agents and jobs.
 * Without registrations every operation reports idle or stopped at once, so a
 * composition without contributions keeps its previous behavior.
 * @module @deepseek-ai/dsh-workspace/src/interruptible-activity
 */

import type { Activity, ActivityRegistry, ActivitySource, ShutdownReason, StopResult } from './types.ts'

/** Logger the registry reports source failures to. */
export interface InterruptibleActivityLogger {
  warn(message: string): void
}

interface Registration {
  readonly source: ActivitySource
}

const STOPPED: StopResult = { kind: 'stopped' }

/** Result of waiting for a source call that may outlive its caller. */
type Settled<T> =
  | { readonly kind: 'value'; readonly value: T }
  | { readonly kind: 'failed'; readonly error: unknown }
  | { readonly kind: 'abandoned' }

/**
 * Wait for one source call until it settles, `signal` aborts, or `deadlineMs` passes.
 * A call that is abandoned keeps running; its later failure is reported to `onLateFailure`.
 */
async function settleWithin<T>(
  call: () => Promise<T>,
  signal: AbortSignal,
  deadlineMs: number,
  onLateFailure: (error: unknown) => void,
): Promise<Settled<T>> {
  if (signal.aborted) return { kind: 'abandoned' }
  let started: Promise<T>
  try {
    started = call()
  } catch (error) {
    return { kind: 'failed', error }
  }
  const abandoned = Promise.withResolvers<Settled<T>>()
  const abandon = (): void => { abandoned.resolve({ kind: 'abandoned' }) }
  const remaining = deadlineMs - performance.now()
  const timer = Number.isFinite(remaining) ? setTimeout(abandon, Math.max(0, remaining)) : undefined
  signal.addEventListener('abort', abandon, { once: true })
  const outcome = started.then(
    (value): Settled<T> => ({ kind: 'value', value }),
    (error: unknown): Settled<T> => ({ kind: 'failed', error }),
  )
  try {
    const winner = await Promise.race([outcome, abandoned.promise])
    if (winner.kind === 'abandoned') {
      void outcome.then((late) => { if (late.kind === 'failed') onLateFailure(late.error) })
    }
    return winner
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', abandon)
  }
}

/** Late failures of waits that cannot fail, such as waiting for a recorded freeze outcome. */
function ignoreLateFailure(): void {}

/**
 * Ordered set of {@link ActivitySource} registrations. Sources stop in reverse
 * registration order: a consumer registers after the source it depends on, so
 * the consumer releases its use before its dependency stops.
 */
export class InterruptibleActivityRegistry implements ActivityRegistry {
  private readonly registrations = new Set<Registration>()
  /** Freeze outcome per registration for the current frozen period; `false` failed. */
  private readonly freezes = new Map<Registration, Promise<boolean>>()
  /** Aborted by {@link thaw}; bounds the freezes of the current frozen period. */
  private frozenPeriod: AbortController | undefined

  /** @param logger - receives source failures, which otherwise only change a reported result. */
  constructor(private readonly logger: InterruptibleActivityLogger) {}

  /**
   * Add one source until the returned disposer runs.
   * @param source - the contributed source.
   * @returns disposer removing exactly this registration.
   */
  register(source: ActivitySource): () => void {
    const registration: Registration = { source }
    this.registrations.add(registration)
    if (this.frozenPeriod !== undefined) this.freezes.set(registration, this.freezeOne(registration, this.frozenPeriod.signal))
    return () => {
      this.registrations.delete(registration)
      this.freezes.delete(registration)
    }
  }

  /**
   * Ask every source whether stopping now would interrupt work.
   * @param signal - abandons the inspection; unanswered sources count as `unknown`.
   * @returns `active` when any source is active, otherwise `unknown` when any
   *   source failed, did not answer, or could not be frozen, otherwise `idle`.
   */
  async inspect(signal: AbortSignal): Promise<Activity> {
    const activities = await Promise.all([...this.registrations].map(registration => this.inspectOne(registration, signal)))
    if (activities.includes('active')) return 'active'
    if (activities.includes('unknown')) return 'unknown'
    return 'idle'
  }

  /**
   * Refuse new work in every source until {@link thaw}. Freezing an already
   * frozen registry waits for the freezes of the current period.
   * @param signal - abandons waiting for the sources.
   * @returns resolution once every source froze.
   * @throws Error naming how many sources failed or did not answer; the registry stays frozen.
   */
  async freeze(signal: AbortSignal): Promise<void> {
    this.frozenPeriod ??= new AbortController()
    const period = this.frozenPeriod.signal
    for (const registration of this.registrations) {
      if (!this.freezes.has(registration)) this.freezes.set(registration, this.freezeOne(registration, period))
    }
    const outcomes = await Promise.all([...this.freezes.values()].map(async (frozen) => {
      const settled = await settleWithin(() => frozen, signal, Infinity, ignoreLateFailure)
      return settled.kind === 'value' && settled.value
    }))
    const failures = outcomes.filter(frozen => !frozen).length
    if (failures > 0) throw new Error(`interruptible activity: ${String(failures)} source(s) did not freeze`)
  }

  /** Admit new work in every source again. A source whose thaw throws is logged and stays registered. */
  thaw(): void {
    if (this.frozenPeriod === undefined) return
    this.frozenPeriod.abort()
    this.frozenPeriod = undefined
    this.freezes.clear()
    for (const { source } of this.registrations) {
      try {
        source.thaw()
      } catch (error) {
        this.logger.warn(`interruptible activity: thaw failed: ${String(error)}`)
      }
    }
  }

  /**
   * Freeze every source, then stop them in reverse registration order under
   * one shared deadline. The registry stays frozen afterwards. A source that
   * fails to freeze is logged and still asked to stop.
   * @param reason - why the Host stops.
   * @param deadlineMs - absolute `performance.now()` value shared by the freeze and every stop.
   * @param signal - abandons the remaining work.
   * @returns `stopped` when every source stopped, otherwise the first pending result in stop order.
   */
  async stop(reason: ShutdownReason, deadlineMs: number, signal: AbortSignal): Promise<StopResult> {
    const freezeSignal = AbortSignal.any([signal, AbortSignal.timeout(Math.max(0, Math.ceil(deadlineMs - performance.now())))])
    try {
      await this.freeze(freezeSignal)
    } catch (error) {
      this.logger.warn(`interruptible activity: stopping without a complete freeze: ${String(error)}`)
    }
    let result = STOPPED
    for (const { source } of [...this.registrations].reverse()) {
      const stopped = await this.stopOne(source, reason, deadlineMs, signal)
      if (result.kind === 'stopped') result = stopped
    }
    return result
  }

  private async inspectOne(registration: Registration, signal: AbortSignal): Promise<Activity> {
    const frozen = this.freezes.get(registration)
    if (frozen !== undefined) {
      const freezeOutcome = await settleWithin(() => frozen, signal, Infinity, ignoreLateFailure)
      const isFrozen = freezeOutcome.kind === 'value' && freezeOutcome.value
      if (!isFrozen) return 'unknown'
    }
    const settled = await settleWithin(() => registration.source.inspect(signal), signal, Infinity, this.lateFailure('inspect'))
    if (settled.kind === 'value') return settled.value
    if (settled.kind === 'failed') this.logger.warn(`interruptible activity: inspect failed: ${String(settled.error)}`)
    return 'unknown'
  }

  private async freezeOne(registration: Registration, signal: AbortSignal): Promise<boolean> {
    const settled = await settleWithin(() => registration.source.freeze(signal), signal, Infinity, this.lateFailure('freeze'))
    if (settled.kind === 'failed') this.logger.warn(`interruptible activity: freeze failed: ${String(settled.error)}`)
    return settled.kind === 'value'
  }

  private async stopOne(source: ActivitySource, reason: ShutdownReason, deadlineMs: number, signal: AbortSignal): Promise<StopResult> {
    const settled = await settleWithin(() => source.stop(reason, deadlineMs, signal), signal, deadlineMs, this.lateFailure('stop'))
    if (settled.kind === 'value') return settled.value
    if (settled.kind === 'failed') {
      this.logger.warn(`interruptible activity: stop failed: ${String(settled.error)}`)
      return { kind: 'pending', reason: 'unconfirmed' }
    }
    return { kind: 'pending', reason: 'timeout' }
  }

  private lateFailure(operation: string): (error: unknown) => void {
    return (error) => { this.logger.warn(`interruptible activity: ${operation} failed after it was abandoned: ${String(error)}`) }
  }
}
