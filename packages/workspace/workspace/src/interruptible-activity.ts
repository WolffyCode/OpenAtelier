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
  readonly owner: string
  readonly generation: number
  confirmed: boolean
  handedOff: boolean
}

const STOPPED: StopResult = { kind: 'stopped' }

/** Result of waiting for a source call that may outlive its caller. */
type Settled<T> =
  | { readonly kind: 'value'; readonly value: T }
  | { readonly kind: 'failed'; readonly error: unknown }
  | { readonly kind: 'abandoned' }

interface Freeze {
  readonly controller: AbortController
  readonly outcome: Promise<boolean>
}

/** Wait for the source or cancellation. A detached failure still has an owner. */
async function settleWithin<T>(
  call: () => Promise<T>,
  signal: AbortSignal,
  onLateFailure: (error: unknown) => void,
): Promise<Settled<T>> {
  if (signal.aborted) return { kind: 'abandoned' }
  const abandoned = Promise.withResolvers<Settled<T>>()
  const abandon = (): void => { abandoned.resolve({ kind: 'abandoned' }) }
  signal.addEventListener('abort', abandon, { once: true })
  try {
    const outcome = call().then(
      (value): Settled<T> => ({ kind: 'value', value }),
      (error: unknown): Settled<T> => {
        if (signal.aborted) onLateFailure(error)
        return { kind: 'failed', error }
      },
    )
    return await Promise.race([abandoned.promise, outcome])
  } catch (error) {
    return { kind: 'failed', error }
  } finally {
    signal.removeEventListener('abort', abandon)
  }
}

/**
 * Ordered set of {@link ActivitySource} registrations. Sources stop in reverse
 * registration order: a consumer registers after the source it depends on, so
 * the consumer releases its use before its dependency stops.
 */
export class InterruptibleActivityRegistry implements ActivityRegistry {
  private readonly registrations = new Set<Registration>()
  private readonly freezes = new Map<Registration, Freeze>()
  private readonly unrestored = new Set<Registration>()
  private frozen = false
  private stopping = false
  private revision = 0

  /** Invalidates checks across registrations, removals and recovery. */
  get version(): number { return this.revision }

  /** Whether failed releases still block update admission. */
  get recovering(): boolean { return this.unrestored.size > 0 }

  /** @param logger - receives source failures, which otherwise only change a reported result. */
  constructor(private readonly logger: InterruptibleActivityLogger) {}

  /**
   * Add one source until the returned disposer runs.
   * @param source - the contributed source.
   * @param owner - name of the lifecycle owner that releases this contribution.
   * @returns a disposer scoped to this generation. Pass stopped only after destruction.
   */
  register(source: ActivitySource, owner: string = source.constructor.name): (result?: StopResult) => void {
    if (this.stopping) throw /* plain-error: The desktop shell only learns that the check failed. */ new Error(
      'interruptible activity: Host is stopping',
    )
    const registration: Registration = { source, owner, generation: this.revision, confirmed: false, handedOff: false }
    this.registrations.add(registration)
    this.revision++
    if (this.frozen) this.beginFreeze(registration)
    return (result) => {
      if (this.registrations.delete(registration)) {
        this.revision++
        this.freezes.get(registration)?.controller.abort()
      }
      if (result?.kind === 'stopped') {
        registration.confirmed = true
        if (this.unrestored.delete(registration)) this.revision++
      } else if (this.unrestored.has(registration)) this.handOff(registration)
    }
  }

  private handOff(registration: Registration): void {
    if (registration.handedOff) return
    registration.handedOff = true
    this.logger.warn(`interruptible activity: registration ${String(registration.generation)} awaits destruction by ${registration.owner}`)
  }

  /**
   * Ask every source whether stopping now would interrupt work.
   * @param signal - abandons the inspection; unanswered sources count as `unknown`.
   * @returns `active` when any source is active, otherwise `unknown` when any
   *   source failed, did not answer, or could not be frozen, otherwise `idle`.
   */
  async inspect(signal: AbortSignal): Promise<Activity> {
    const revision = this.revision
    const activities = await Promise.all([...this.registrations].map(registration => this.inspectOne(registration, signal)))
    if (activities.includes('active')) return 'active'
    if (revision !== this.revision || this.unrestored.size > 0) return 'unknown'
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
    if (this.unrestored.size > 0) throw /* plain-error: The desktop shell only learns that the check failed. */ new Error(
      'interruptible activity: retry thaw first',
    )
    this.frozen = true
    const revision = this.revision
    for (const registration of this.registrations) {
      if (!this.freezes.has(registration)) this.beginFreeze(registration)
    }
    const outcomes = await Promise.all([...this.freezes.values()].map(freeze => this.isFrozen(freeze, signal)))
    const failures = outcomes.filter(frozen => !frozen).length
    if (failures > 0) throw /* plain-error: The desktop shell only learns that the check failed. */ new Error(
      `interruptible activity: ${String(failures)} source(s) did not freeze`,
    )
    if (revision !== this.revision) throw /* plain-error: The desktop shell only learns that the check failed. */ new Error(
      'interruptible activity: freeze superseded',
    )
  }

  /** Release every touched source. A failed release stays outstanding for the next thaw. */
  thaw(): void {
    this.revision++
    this.frozen = false
    for (const [registration, freeze] of this.freezes) {
      if (!registration.confirmed) this.unrestored.add(registration)
      freeze.controller.abort()
    }
    this.freezes.clear()
    for (const registration of this.unrestored) this.release(registration)
    if (this.unrestored.size > 0) throw /* plain-error: The desktop shell only learns that the check failed. */ new Error(
      `interruptible activity: ${String(this.unrestored.size)} source(s) did not thaw`,
    )
  }

  private release(registration: Registration): void {
    if (registration.confirmed || registration.handedOff) return
    try {
      registration.source.thaw()
      this.unrestored.delete(registration)
    } catch (error) {
      this.unrestored.add(registration)
      if (!this.registrations.has(registration)) this.handOff(registration)
      this.logger.warn(`interruptible activity: thaw failed: ${String(error)}`)
    }
  }

  private beginFreeze(registration: Registration): void {
    const controller = new AbortController()
    const ready = Promise.withResolvers<boolean>()
    this.freezes.set(registration, { controller, outcome: ready.promise })
    const { source } = registration
    const freeze = async (): Promise<void> => {
      try {
        await source.freeze(controller.signal)
        ready.resolve(!controller.signal.aborted)
      } catch (error) {
        this.logger.warn(`interruptible activity: freeze failed: ${String(error)}`)
        ready.resolve(false)
      } finally {
        // An old completion must never thaw a newer freeze of the same source.
        if (controller.signal.aborted && !this.stopping && !this.freezes.has(registration)) {
          const refrozen = [...this.freezes.keys()].some(entry => entry.source === source)
          if (!refrozen) this.release(registration)
        }
      }
    }
    void freeze()
  }

  private async isFrozen(freeze: Freeze, signal: AbortSignal): Promise<boolean> {
    const scope = AbortSignal.any([signal, freeze.controller.signal])
    const result = await settleWithin(() => freeze.outcome, scope, this.lateFailure('freeze'))
    if (signal.aborted) freeze.controller.abort()
    return result.kind === 'value' && result.value
  }

  /**
   * Close registration and stop sources in reverse order under one deadline.
   * @param reason - why the Host stops.
   * @param deadlineMs - absolute performance.now() value shared by freeze and stop.
   * @param signal - abandons the remaining work.
   * @returns the first pending result, or stopped after timely confirmation.
   */
  async stop(reason: ShutdownReason, deadlineMs: number, signal: AbortSignal): Promise<StopResult> {
    this.stopping = true
    if (reason === 'update' && this.recovering) return { kind: 'pending', reason: 'unconfirmed' }
    if (this.registrations.size === 0) return STOPPED
    const budget = new AbortController()
    const scope = AbortSignal.any([signal, budget.signal])
    const expire = (): void => {
      budget.abort()
      for (const freeze of this.freezes.values()) freeze.controller.abort()
    }
    const expired = (): boolean => {
      if (scope.aborted || performance.now() >= deadlineMs) {
        expire()
        return true
      }
      return false
    }
    const timeout: StopResult = { kind: 'pending', reason: 'timeout' }
    if (expired()) return timeout
    const timer = setTimeout(expire, Math.ceil(deadlineMs - performance.now()))
    let result = STOPPED
    try {
      try {
        await this.freeze(scope)
      } catch (error) {
        this.logger.warn(`interruptible activity: stopping without a complete freeze: ${String(error)}`)
        result = { kind: 'pending', reason: 'unconfirmed' }
      }
      for (const { source } of [...this.registrations].reverse()) {
        if (expired()) {
          // Dependencies still need the shutdown notice for recovery bookkeeping.
          // The aborted signal rules out waiting or accepting their confirmation.
          void Promise.resolve().then(() => source.stop(reason, deadlineMs, scope)).catch(this.lateFailure('stop'))
          continue
        }
        const stopped = await this.stopOne(source, reason, deadlineMs, scope)
        if (result.kind === 'stopped') result = stopped
      }
      return expired() ? timeout : result
    } finally {
      clearTimeout(timer)
    }
  }

  private async inspectOne(registration: Registration, signal: AbortSignal): Promise<Activity> {
    const freeze = this.freezes.get(registration)
    if (freeze && !await this.isFrozen(freeze, signal)) return 'unknown'
    const settled = await settleWithin(() => registration.source.inspect(signal), signal, this.lateFailure('inspect'))
    if (settled.kind === 'value') return settled.value
    if (settled.kind === 'failed') this.logger.warn(`interruptible activity: inspect failed: ${String(settled.error)}`)
    return 'unknown'
  }

  private async stopOne(source: ActivitySource, reason: ShutdownReason, deadlineMs: number, signal: AbortSignal): Promise<StopResult> {
    const settled = await settleWithin(() => source.stop(reason, deadlineMs, signal), signal, this.lateFailure('stop'))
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
