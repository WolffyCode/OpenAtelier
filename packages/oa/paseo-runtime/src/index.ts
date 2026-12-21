/** Host-side lease ownership and desktop shutdown participation. */
import { spawn } from 'node:child_process'
import { EventEmitter, on } from 'node:events'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { createHostClient } from '@getpaseo/client/node'
import type { ActivityRegistry, ActivitySource, Activity, ShutdownReason, StopResult } from '@deepseek-ai/dsh-workspace'
import type { Health, HostSource } from '@openatelier/agent-contracts/host'
import { ProbeWindow, protectionMs } from './activity.ts'
import { supervisorEnvironment } from './environment.ts'
import { Instance, type Connection, type Deployment } from './instance.ts'
import { ownDeployment, serverResources } from './resources.ts'
import { IdentityConflict, type PaseoInstallation, type Owner } from './storage.ts'

export { supplierMetadataKey, supplierPlugin, supplyMethod } from './suppliers.ts'

const stopBudgetMs = 6_000
const healthEvent = 'health'
/** An agent in one of these states would lose its turn, including one that waits for the user's answer. */
const workingStatuses: ('initializing' | 'running')[] = ['initializing', 'running']
const shutdownReserveMs = 2000
/** Lifecycle owner named to the activity registry, which must confirm the runtime's destruction. */
const owner = 'oa-paseo-runtime'
const defaultTimeoutMs = 15_000
const defaultRetries = 2
const defaultDelayMs = 250

/** Desktop Host runtime service. */
export const name = 'oaPaseoRuntime'
/** The workspace owns shutdown order; the local Host's identity names the installation. */
export const inject = ['workspaceRegistry', 'oaHostSource']

type OfficialClient = ReturnType<typeof createHostClient>

/** Everything about the installation comes from the running Host unless it is given here. */
export interface Config extends Partial<PaseoInstallation> {
  /**
   * Absolute directory of the running installation. The pinned `@getpaseo/server` package must resolve inside it,
   * so a workspace or machine-wide Paseo is never launched. Defaults to the installation this package belongs to.
   */
  deploymentRoot?: string
  /** Milliseconds allowed for each launch, credential read and handshake attempt. Defaults to 15000. */
  timeoutMs?: number
  /** Further connection attempts after a failure. Identity conflicts are never retried. Defaults to 2. */
  retries?: number
  /** Milliseconds to wait between connection attempts. Defaults to 250. */
  retryDelayMs?: number
}

interface Host {
  oaHostSource: HostSource
  workspaceRegistry: { activities: ActivityRegistry }
  provide(key: typeof name, service: Runtime<OfficialClient>): void
  effect(register: () => () => void | Promise<void>): void
}

/** Register before the provider so its active turns drain before daemon shutdown.
 * @param ctx Host plugin context.
 * @param config Private deployment settings.
 */
export async function apply(ctx: Host, config: Config): Promise<void> {
  const server = serverResources(config.deploymentRoot ?? ownDeployment())
  const { OA_DATA_ROOT: root = '', OA_CHANNEL: channel = '' } = process.env
  const control = await import('@getpaseo/server/daemon-control')
  const { createHostClient } = await import('@getpaseo/client/node')
  const executable = process.versions.electron ? 'electron' : 'node'
  const runtime = new PaseoRuntime({
    root, channel, installationId: ctx.oaHostSource.local().id, ...config, control, client: createHostClient, server,
    command: process.execPath, executable, stopLater: stopLater(executable),
    environment: process.env, timeoutMs: config.timeoutMs ?? defaultTimeoutMs,
    retries: config.retries ?? defaultRetries, retryDelayMs: config.retryDelayMs ?? defaultDelayMs,
    // Background cleanup has no caller to reject. The journal preserves work for the next launch.
    report: (error) => {
      process.emitWarning(error instanceof Error ? error : /* plain-error: Wraps a thrown non-Error value. */ new Error(
        'Paseo lifecycle failure', { cause: error },
      ))
    },
  })
  ctx.effect(() => {
    const unregister = ctx.workspaceRegistry.activities.register(runtime, owner)
    return async () => {
      const signal = AbortSignal.timeout(stopBudgetMs + shutdownReserveMs)
      let result: StopResult | undefined
      try {
        await runtime.freeze(signal)
        result = await runtime.stop('dispose', performance.now() + stopBudgetMs, signal)
      } finally {
        // Only a confirmed stop tells the registry this source is destroyed. Without it, a source whose thaw failed
        // keeps updates blocked until the Host restarts (dsh-workspace ActivityRegistry.register).
        unregister(result)
      }
    }
  })
  ctx.provide(name, runtime)
}

/** @param executable Kind of executable the Host runs on.
 * @returns Starts `scripts/stop-later.mjs` so that it outlives the Host.
 */
function stopLater(executable: 'node' | 'electron'): Deployment<Connection>['stopLater'] {
  return (home, journal, waitMs) => {
    const script = join(import.meta.dirname, '..', 'scripts', 'stop-later.mjs')
    spawn(process.execPath, [script, home, journal, String(Math.ceil(waitMs))], {
      detached: true, stdio: 'ignore', env: supervisorEnvironment(process.env, home, executable),
    }).unref()
  }
}

/** A client is valid only until release or generation loss. */
export interface Lease<Client> {
  readonly generation: number
  readonly client: Client
  readonly lost: AbortSignal
  release(): void
}

/** Host-only API shared with the directory provider. */
export interface Runtime<Client> extends ActivitySource {
  acquire(signal: AbortSignal): Promise<Lease<Client>>
  observe(signal: AbortSignal): AsyncIterable<Health>
  recordProbe(key: string, generation: number, phase: 'start' | 'finish'): void
  /** Stable identity of this installation's daemon, unchanged across restarts and generations. */
  readonly installationId: string
}

interface Session<C> {
  client: C
  generation: number
  owner: Owner
  lost: AbortController
  probes: ProbeWindow
  stalls: Map<string, NodeJS.Timeout>
  unsubscribe: () => void
  leases: number
  recovering: boolean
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
  private health: Health = { state: 'idle' }
  private generation = 0
  private current: Session<C> | undefined
  private opening: Promise<Session<C>> | undefined
  private stopping: Promise<StopResult> | undefined
  private frozen = false
  private timer: NodeJS.Timeout | undefined
  private readonly config: Deployment<C>
  readonly installationId: string

  constructor(config: Deployment<C>) {
    this.config = config
    this.installationId = config.installationId
    this.instance = new Instance(config)
  }

  private publish(health: Health) {
    this.health = health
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
      generation: session.generation, client: session.client, lost: session.lost.signal,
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
    const { retries, timeoutMs, retryDelayMs } = this.config
    for (let attempt = 0; ; attempt++) {
      try {
        const opened = await this.instance.open(AbortSignal.timeout(timeoutMs))
        const session: Session<C> = {
          ...opened, generation: ++this.generation, lost: new AbortController(),
          probes: new ProbeWindow(opened.attached), stalls: new Map(), leases: 0,
          unsubscribe: opened.client.subscribeConnectionStatus(({ status }) => {
            if (status === 'disconnected' || status === 'disposed') {
              this.disconnected(opened.client)
            }
          }),
        }
        this.current = session
        this.publish({ state: 'online', generation: session.generation })
        return session
      } catch (error) {
        const conflict = error instanceof IdentityConflict
        if (conflict || attempt >= retries || this.frozen) {
          this.publish({ state: 'offline', reason: conflict ? 'identity' : 'connection' })
          throw error
        }
        await delay(retryDelayMs)
      }
    }
  }

  private disconnected(client: C) {
    const session = this.current
    if (session?.client !== client) {
      return
    }
    this.detach(session)
    this.publish({ state: 'offline', reason: 'disconnect' })
    if (!this.frozen) {
      // Connection errors are already published by connect for all observers.
      void this.ensureOnline().catch((error: unknown) => {
        this.config.report(error)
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
    clearTimeout(this.timer)
    const remaining = session.probes.remaining
    if (Number.isFinite(remaining)) {
      this.timer = setTimeout(() => {
        if (this.current === session && !session.leases && !this.frozen) {
          void this.stop('dispose', performance.now() + stopBudgetMs, new AbortController().signal)
            .catch((error: unknown) => {
              this.config.report(error)
            })
        }
      }, remaining)
    }
  }

  async inspect(signal: AbortSignal): Promise<Activity> {
    signal.throwIfAborted()
    const { current } = this
    if (!current) {
      const stage = this.instance.storage.owner()?.stage
      const idle = this.health.state === 'idle' && (!stage || stage === 'stopped')
      return idle ? 'idle' : 'unknown'
    }
    if (current.probes.remaining) {
      return 'active'
    }
    // An agent keeps working whether or not anyone watches its Session, so the daemon itself is asked.
    const working = await until(current.client.fetchAgents({ filter: { statuses: workingStatuses }, page: { limit: 1 } }), signal)
    return working.entries.length > 0 ? 'active' : 'idle'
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
    const session = this.current
    if (this.opening) {
      return this.pending('unconfirmed')
    }
    const deadline = Math.min(deadlineMs, performance.now() + stopBudgetMs)
    const { storage } = this.instance
    const owner = session?.owner ?? storage.owner()
    if (!owner) {
      return { kind: 'stopped' }
    }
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
    const remaining = Math.floor(deadline - performance.now())
    if (remaining <= 0 || signal.aborted) {
      return this.pending('timeout')
    }
    const cutoff = AbortSignal.any([signal, AbortSignal.timeout(remaining)])
    try {
      const operation = session
        ? this.instance.stop(owner, deadline, cutoff)
        : this.instance.recover(owner, deadline, cutoff)
      const stopped = await until(operation, cutoff)
      if (!stopped) {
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
      return this.pending(cutoff.aborted ? 'timeout' : 'unconfirmed')
    }
  }

  private pending(reason: Extract<StopResult, { kind: 'pending' }>['reason']): StopResult {
    this.publish({ state: 'pending-cleanup', reason })
    return { kind: 'pending', reason }
  }
}
