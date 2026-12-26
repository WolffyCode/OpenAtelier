/** The private daemon's lease ownership, health and shutdown for one installation. */
import { EventEmitter, on } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import type { Activity, ActivitySource, ShutdownReason, StopResult } from '@deepseek-ai/dsh-workspace'
import type { Health, OfflineReason } from '@openatelier/agent-contracts/host'
import { ProbeWindow, protectionMs } from './activity.ts'
import { Instance, StillLeaving, type Connection, type Deployment } from './instance.ts'
import { IdentityConflict, type Owner } from './storage.ts'
import type { Launcher, Places } from './supplier-names.ts'

/** Milliseconds one shutdown may take. */
export const stopBudgetMs = 6_000
const healthEvent = 'health'
/** An agent in one of these states would lose its turn, including one that waits for the user's answer. */
const workingStatuses: ('initializing' | 'running')[] = ['initializing', 'running']
/** The most the daemon lists at once. */
const workingLimit = 200

/** A client is valid only until release or generation loss. */
export interface Lease<Client> {
  readonly generation: number
  /** When the connection was made. The daemon may have been started anew just before, and with it every agent. */
  readonly connectedAt: number
  readonly client: Client
  readonly lost: AbortSignal
  release(): void
}

/** Host-only API shared with the directory provider. */
export interface Runtime<Client> extends ActivitySource {
  /**
   * Tells the runtime that its Host is the one that serves the data directory. Only then does a stop also end a daemon
   * that an earlier Host left running: until then that daemon may be the one another live Host works with.
   */
  claim(): void
  /**
   * Say where a command is that the daemon starts agents with; it holds from the next start of one on.
   * @param name - what the daemon calls it, such as `claude`.
   * @param path - its absolute path; undefined to have the daemon look for it itself.
   */
  placeCommand(name: string, path: string | undefined): void
  /**
   * Have the daemon keep Sessions of a provider in another place as well, under the id `storeProvider` gives. It goes on with
   * what it does meanwhile, and every later daemon has that place too.
   * @param base - the daemon's id of the provider, one of the deployment's.
   * @param places - the variables that say where.
   * @param launcher - the connection that keeps them there, when it has a command of its own, which the daemon then starts.
   * @returns settles once the daemon that runs knows of it, at once while none does.
   */
  keepStore(base: string, places: Places, launcher?: Launcher): Promise<void>
  /**
   * Say which connections of a provider have a command of their own now, whenever they change. The daemon starts none that is
   * no longer among them. Sessions are only kept for one once `keepStore` was told of it.
   * @param base - the daemon's id of the provider.
   * @param launchers - all of them.
   * @returns settles once the daemon that runs knows of them, at once while none does.
   */
  setLaunchers(base: string, launchers: readonly Launcher[]): Promise<void>
  /**
   * Take a lease on the running daemon, starting one if none runs.
   * @param signal - gives up waiting for it.
   * @returns the lease, to be released; rejects when the daemon is replaced or put away meanwhile.
   */
  acquire(signal: AbortSignal): Promise<Lease<Client>>
  /**
   * Follow the health of the daemon.
   * @param signal - ends it.
   * @returns the health now, and then every change of it.
   */
  observe(signal: AbortSignal): AsyncIterable<Health>
  /** The latest health, as `observe` tells it. */
  readonly health: Health
  /**
   * Note that a request to the daemon began or was answered, by which one that hangs is told.
   * @param key - which request.
   * @param generation - the lease's; one that is over is ignored.
   * @param phase - whether it began or was answered.
   */
  recordProbe(key: string, generation: number, phase: 'start' | 'finish'): void
  /**
   * Counts the agents that work or wait for the user. Zero while no daemon runs: asking never starts one.
   * @param signal - gives up on a daemon that does not answer.
   * @returns how many.
   */
  countWorking(signal: AbortSignal): Promise<number>
  /** Stable identity of this installation's daemon, unchanged across restarts and generations. */
  readonly installationId: string
}

interface Session<C> {
  client: C
  generation: number
  connectedAt: number
  owner: Owner
  lost: AbortController
  probes: ProbeWindow
  stalls: Map<string, NodeJS.Timeout>
  unsubscribe: () => void
  leases: number
  recovering: boolean
}

/** @param error Why the daemon could not be reached.
 * @returns The same as the health tells it.
 */
function offlineReason(error: unknown): OfflineReason {
  if (error instanceof IdentityConflict) {
    return 'identity'
  }
  return error instanceof StillLeaving ? 'leaving' : 'connection'
}

async function until<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted()
  let cancel!: () => void
  const cancelled = new Promise<never>((_, reject) => {
    cancel = () => {
      const reason: unknown = signal.reason
      reject(reason instanceof Error ? reason : /* plain-error: Wraps an abort reason that is not an Error. */ new Error(
        'Operation aborted', { cause: reason },
      ))
    }
    signal.addEventListener('abort', cancel, { once: true })
  })
  try {
    return await Promise.race([operation, cancelled])
  } finally {
    signal.removeEventListener('abort', cancel)
  }
}

/** One runtime per desktop installation. No process starts until a provider asks for a lease. */
export class PaseoRuntime<C extends Connection> implements Runtime<C> {
  private readonly instance: Instance<C>
  private readonly events = new EventEmitter()
  private latest: Health = { state: 'idle' }
  private generation = 0
  private current: Session<C> | undefined
  private opening: Promise<Session<C>> | undefined
  /** Ends the opening under way once the Host stops. */
  private giveUp = new AbortController()
  private stopping: Promise<StopResult> | undefined
  private frozen = false
  private isClaimed = false
  /** Why the daemon did not start, as the log has it: whoever needs it goes on trying, and it is told once. */
  private toldFailure: string | undefined
  private timer: NodeJS.Timeout | undefined
  private readonly config: Deployment<C>
  readonly installationId: string

  constructor(config: Deployment<C>) {
    this.config = config
    this.installationId = config.installationId
    this.instance = new Instance(config)
  }

  get health(): Health {
    return this.latest
  }

  claim() {
    this.isClaimed = true
  }

  placeCommand(name: string, path: string | undefined) {
    this.instance.placeCommand(name, path)
  }

  async keepStore(base: string, places: Places, launcher?: Launcher): Promise<void> {
    this.instance.storage.addStore(base, places, launcher)
    await this.tellStores()
  }

  async setLaunchers(base: string, launchers: readonly Launcher[]): Promise<void> {
    this.instance.storage.setLaunchers(base, launchers)
    await this.tellStores()
  }

  private async tellStores(): Promise<void> {
    if (this.current) await this.instance.tellStores(this.current.client)
  }

  private publish(health: Health) {
    this.latest = health
    this.events.emit(healthEvent, health)
  }

  async *observe(signal: AbortSignal): AsyncIterable<Health> {
    const changes = on(this.events, healthEvent, { signal })
    try {
      yield this.health
      for await (const [change] of changes) {
        yield change
      }
    } finally {
      await changes.return?.()
    }
  }

  async acquire(signal: AbortSignal): Promise<Lease<C>> {
    signal.throwIfAborted()
    this.assertAccepting()
    const session = this.current ?? await until(this.ensureOnline(), signal)
    signal.throwIfAborted()
    if (session !== this.current || this.frozen) {
      throw /* plain-error: The caller waits for the next generation on any failure. */ new Error('Generation unavailable')
    }
    session.leases++
    let released = false
    return {
      generation: session.generation, connectedAt: session.connectedAt, client: session.client, lost: session.lost.signal,
      release: () => {
        if (released) {
          return
        }
        released = true
        session.leases--
        this.schedule(session)
      },
    }
  }

  // A separate check keeps the compiler from assuming the flag is still false after the launch awaits.
  private assertAccepting() {
    if (this.frozen || this.stopping) {
      throw /* plain-error: A frozen runtime refuses every lease alike. */ new Error('Runtime frozen')
    }
  }

  private ensureOnline() {
    this.opening ??= this.connect().finally(() => { this.opening = undefined })
    return this.opening
  }

  private async connect(): Promise<Session<C>> {
    this.publish({ state: 'starting' })
    const given = this.giveUp = new AbortController()
    const { retries, timeoutMs, retryDelayMs } = this.config
    for (let attempt = 0; ; attempt++) {
      try {
        const opened = await this.instance.open(AbortSignal.any([given.signal, AbortSignal.timeout(timeoutMs)]))
        const session: Session<C> = {
          ...opened, generation: ++this.generation, connectedAt: Date.now(), lost: new AbortController(),
          probes: new ProbeWindow(opened.attached), stalls: new Map(), leases: 0,
          unsubscribe: opened.client.subscribeConnectionStatus(({ status }) => {
            if (status === 'disconnected' || status === 'disposed') {
              this.disconnected(opened.client)
            }
          }),
        }
        this.current = session
        this.toldFailure = undefined
        this.publish({ state: 'online', generation: session.generation })
        return session
      } catch (error) {
        const reason = offlineReason(error)
        const isGivenUp = this.frozen || given.signal.aborted
        if (reason === 'identity' || attempt >= retries || isGivenUp) {
          if (!isGivenUp) this.tellFailure(error)
          this.publish({ state: 'offline', reason })
          throw error
        }
        await delay(retryDelayMs)
      }
    }
  }

  private tellFailure(error: unknown) {
    const failure = `The private daemon did not start: ${String(error)}`
    if (failure !== this.toldFailure) {
      this.config.report(/* plain-error: Reported to the Host log only. */ new Error(failure, { cause: error }))
    }
    this.toldFailure = failure
  }

  private disconnected(client: C) {
    const session = this.current
    if (session?.client !== client) {
      return
    }
    this.detach(session)
    this.publish({ state: 'offline', reason: 'disconnect' })
    if (!this.frozen) {
      void this.ensureOnline().catch(() => {
        // Told and published by `connect`.
      })
    }
  }

  private detach(session: Session<C>) {
    clearTimeout(this.timer)
    for (const alarm of session.stalls.values()) {
      clearTimeout(alarm)
    }
    this.current = undefined
    session.unsubscribe()
    session.lost.abort()
    void session.client.close().catch((error: unknown) => {
      this.config.report(error)
    })
  }

  recordProbe(key: string, generation: number, phase: 'start' | 'finish') {
    const session = this.current
    if (!session || session.generation !== generation) {
      return
    }
    session.probes.record(key, phase)
    this.watchStall(session, key, phase)
    this.schedule(session)
  }

  // A start whose finish never arrives keeps every exit pending until the connection is replaced.
  private watchStall(session: Session<C>, key: string, phase: 'start' | 'finish') {
    clearTimeout(session.stalls.get(key))
    session.stalls.delete(key)
    if (phase === 'finish') {
      return
    }
    const alarm = setTimeout(() => {
      session.stalls.delete(key)
      this.config.report(/* plain-error: Reported to the Host log only. */ new Error(
        `Discovery probe ${key} has not finished after ${String(protectionMs)} ms`,
      ))
    }, protectionMs)
    alarm.unref()
    session.stalls.set(key, alarm)
  }

  private schedule(session: Session<C>) {
    if (session !== this.current || !session.recovering || this.frozen || session.leases) {
      return
    }
    const remaining = session.probes.remaining
    clearTimeout(this.timer)
    if (Number.isFinite(remaining)) {
      this.stopUnneeded(session, remaining)
    }
  }

  private stopUnneeded(session: Session<C>, waitMs: number) {
    const isNeeded = () => this.current !== session || session.leases > 0 || this.frozen
    const stop = async () => {
      if (isNeeded()) {
        return
      }
      const activity = await this.inspect(AbortSignal.timeout(stopBudgetMs))
      if (isNeeded()) {
        return
      }
      if (activity === 'active') {
        // The user closed the window on an agent that still works.
        this.stopUnneeded(session, protectionMs)
        return
      }
      await this.stop('dispose', performance.now() + stopBudgetMs, new AbortController().signal)
    }
    this.timer = setTimeout(() => {
      stop().catch((error: unknown) => {
        this.config.report(error)
      })
    }, waitMs)
  }

  async inspect(signal: AbortSignal): Promise<Activity> {
    signal.throwIfAborted()
    if (!this.current) {
      const stage = this.instance.storage.owner()?.stage
      const idle = this.health.state === 'idle' && (!stage || stage === 'stopped')
      return idle ? 'idle' : 'unknown'
    }
    // A discovery that is still protected is no work of the user's: `shutdown` has the daemon stopped after it.
    return await this.countWorking(signal) > 0 ? 'active' : 'idle'
  }

  async countWorking(signal: AbortSignal): Promise<number> {
    if (!this.current) return 0
    // An agent keeps working whether or not anyone watches its Session, so the daemon itself is asked.
    const query = { filter: { statuses: workingStatuses }, page: { limit: workingLimit } }
    const working = await until(this.current.client.fetchAgents(query), signal)
    return working.entries.length
  }

  async freeze(signal: AbortSignal) {
    this.frozen = true
    clearTimeout(this.timer)
    if (this.opening) {
      await until(this.opening, signal)
    }
  }

  thaw() {
    this.frozen = false
    if (this.current) {
      this.schedule(this.current)
    }
  }

  stop(reason: ShutdownReason, deadlineMs: number, signal: AbortSignal): Promise<StopResult> {
    // D1 serializes shutdown. Concurrent callers share the first request and its journal reason.
    this.stopping ??= this.shutdown(reason, deadlineMs, signal).finally(() => { this.stopping = undefined })
    return this.stopping
  }

  private async shutdown(reason: ShutdownReason, deadlineMs: number, signal: AbortSignal): Promise<StopResult> {
    const deadline = Math.min(deadlineMs, performance.now() + stopBudgetMs)
    const { storage } = this.instance
    const { opening } = this
    let isWaitedOut = false
    if (opening) {
      // A daemon that is starting is told to end at once, so it goes even if the Host does not live to see it.
      this.giveUp.abort(/* plain-error: Everyone waiting for the daemon is refused alike. */ new Error('The Host is stopping'))
      const wait = AbortSignal.any([signal, AbortSignal.timeout(Math.max(0, Math.floor(deadline - performance.now())))])
      // How it ended shows in what is left: a session, a journal or neither.
      await until(opening, wait).catch(() => {})
      // Measured by the wait itself: a timer that fires a little early leaves a remainder that is no time to stop in.
      isWaitedOut = wait.aborted
    }
    const session = this.current
    const owner = session?.owner ?? storage.owner()
    if (!owner) {
      return { kind: 'stopped' }
    }
    const isOurs = this.isClaimed || opening !== undefined
    // Never reached by a client, so it runs no discovery that has to be waited for.
    const isUnused = isOurs && owner.stage === 'acquired'
    if (session) {
      if (!storage.markPending(owner, reason)) {
        this.detach(session)
        return this.pending('identity')
      }
      this.publish({ state: 'stopping' })
      this.detach(session)
      if (session.probes.remaining) {
        // Without a known end the discovery started now at the latest.
        this.config.stopLater(storage.home, storage.record, Math.min(session.probes.remaining, protectionMs))
        return this.pending('refresh')
      }
    }
    let isReached = opening !== undefined
    if (!session && !opening && isOurs && owner.stage === 'online') {
      // An earlier Host died and left it, or this one lost it and could not get it back.
      try {
        isReached = await this.instance.isRunning(owner)
      } catch (error) {
        this.config.report(error)
        return this.pending('identity')
      }
    }
    const remaining = Math.floor(deadline - performance.now())
    const isLate = remaining <= 0 || signal.aborted || isWaitedOut
    const isLeft = !session && owner.stage !== 'stopped' && (isUnused ? isLate : isReached)
    if (isLeft && !storage.markPending(owner, reason)) {
      return this.pending('identity')
    }
    if (isLeft || (session && isLate)) {
      this.config.stopLater(storage.home, storage.record, session || isUnused ? 0 : protectionMs)
    }
    if (isLate) {
      return this.pending('timeout')
    }
    if (isLeft) {
      return this.pending('refresh')
    }
    const cutoff = AbortSignal.any([signal, AbortSignal.timeout(remaining)])
    const isStopping = session !== undefined || isUnused
    // A daemon that was told to stop and is still there must not be left to a next start of the Host.
    const leave = () => {
      if (isStopping) {
        this.config.stopLater(storage.home, storage.record, 0)
      }
    }
    try {
      const operation = isStopping
        ? this.instance.stop(owner, deadline, cutoff)
        : this.instance.recover(owner, deadline, cutoff)
      const stopped = await until(operation, cutoff)
      if (!stopped) {
        leave()
        return this.pending('unconfirmed')
      }
      storage.save({ ...owner, stage: 'stopped' })
      this.publish({ state: 'idle' })
      return { kind: 'stopped' }
    } catch (error) {
      this.config.report(error)
      if (error instanceof IdentityConflict) {
        return this.pending('identity')
      }
      leave()
      return this.pending(cutoff.aborted ? 'timeout' : 'unconfirmed')
    }
  }

  private pending(reason: Extract<StopResult, { kind: 'pending' }>['reason']): StopResult {
    this.publish({ state: 'pending-cleanup', reason })
    return { kind: 'pending', reason }
  }
}
