/** One connection per Host. Only loss of the supervisor, not of a worker, requires another client. */
import { once } from 'node:events'
import { createConnection } from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'
import { isSameDaemonInstance, readDaemonInstance, type DaemonInstance } from '@getpaseo/server/daemon-control'
import type { KernelStatus } from '@openatelier/backend-contract'
import type { Kernel, KernelConnection, KernelProcess } from './contract.ts'
import { logTail } from './diagnostics.ts'
import { type Instance, LaunchFailure, VersionConflict } from './instance.ts'
import { Status } from './status.ts'
import { IdentityConflict } from './storage.ts'

const lockDelayMs = 5_000
const attempts = 3
const retryDelayMs = 250

/** Typed failure for an unavailable kernel, including directory borrowers. */
export class Offline extends /* plain-error: BackendError code consumed across processes. */ Error {
  readonly code = 'oa/kernel-offline'
}

type Client = KernelConnection['client']
type Service = Instance<Client>
interface Active {
  lock: DaemonInstance
  client: Client
  ended: AbortController
  unsubscribe?: () => void
  checking: boolean
  failedChecks: number
}

function processRecord(lock: DaemonInstance): KernelProcess {
  const { listen: _listen, ownerEndpoint: _ownerEndpoint, ...record } = lock
  return record
}

/** Per-plugin state; the detached supervisor is not a Cordis resource. */
export class Runtime implements Kernel {
  private readonly states = new Status<KernelStatus>({ state: 'starting' })
  private readonly lifetime = new AbortController()
  private readonly quit = new AbortController()
  private readonly create: () => Service
  private service?: Service
  private active: Active | undefined
  private transition: Promise<void> | undefined
  private closing: Promise<void> | undefined
  private check: NodeJS.Timeout | undefined
  private notify?: (status: KernelStatus) => void
  frozen = false

  readonly home: string

  constructor(home: string, create: () => Service) {
    this.home = home
    this.create = create
  }

  get status() { return this.states.value }

  get process(): KernelProcess | undefined {
    if (this.status.state !== 'online' || !this.active) return undefined
    return processRecord(this.active.lock)
  }

  observe(signal: AbortSignal) { return this.states.observe(signal) }

  start(notify: (status: KernelStatus) => void): void {
    this.notify = notify
    void this.begin('startup')
  }

  private publish(status: KernelStatus): void {
    if (this.status.state === status.state && status.state !== 'offline') return
    this.states.publish(status)
    this.notify?.(status)
  }

  /** Update admission freezes new connections before it rechecks the existing client's work. */
  async inspect(signal: AbortSignal): Promise<'active' | 'idle' | 'unknown'> {
    signal.throwIfAborted()
    const status = this.status
    if (status.state === 'online' && this.active) {
      const work = await this.active.client.fetchAgents({ filter: { statuses: ['initializing', 'running'] }, page: { limit: 1 } })
      if (this.status !== status) return 'unknown'
      return work.entries.length ? 'active' : 'idle'
    }
    if (status.state !== 'offline') return 'unknown'
    if (status.reason === 'identity') return 'idle'
    if (status.reason !== 'failed') return 'unknown'
    try {
      // Without a service the installation itself is damaged, which only an update repairs.
      const supervisor = await (this.service?.running() ?? readDaemonInstance(this.home))
      if (this.status !== status || supervisor) return 'unknown'
      return 'idle'
    } catch {
      // An unreadable lock is not evidence that the supervisor exited.
      return 'unknown'
    }
  }

  async connect(signal: AbortSignal): Promise<KernelConnection> {
    signal.throwIfAborted()
    for await (const status of this.observe(signal)) {
      if (status.state === 'starting') continue
      signal.throwIfAborted()
      const active = this.active
      if (status.state === 'offline' || !active || this.closing || this.frozen) throw new Offline()
      return { client: active.client, ended: active.ended.signal }
    }
    signal.throwIfAborted()
    throw new Offline()
  }

  async openChannel(signal: AbortSignal) {
    const { ended } = await this.connect(signal)
    const lock = this.active?.lock
    const service = this.service
    if (ended.aborted || !lock || !service) throw new Offline()
    const live = await service.running()
    if (!live?.ownerEndpoint || !isSameDaemonInstance(lock, live) || live.serverId !== lock.serverId) throw new Offline()
    if (!live.listen) throw new Offline()
    const opening = AbortSignal.any([signal, ended])
    opening.throwIfAborted()
    const channel = createConnection(service.storage.ownerChannel(live.ownerEndpoint))
    try {
      await once(channel, 'connect', { signal: opening })
      opening.throwIfAborted()
      return { channel, process: processRecord(live) }
    } catch (error) {
      channel.destroy()
      throw error
    }
  }

  async restart(): Promise<void> {
    if (this.closing || this.frozen) throw new Offline()
    await this.begin('restart')
    if (this.status.state !== 'online') throw new Offline()
  }

  private begin(mode: 'startup' | 'restart' | 'recover'): Promise<void> {
    if (this.transition) return this.transition
    this.transition = Promise.resolve().then(async () => {
      const { signal } = this.lifetime
      this.publish({ state: 'starting' })
      const previous = this.active?.lock
      await this.disconnect()
      if (mode === 'restart' && this.service) {
        const current = previous ?? await this.service.running()
        if (current) await this.service.stop(current)
      }
      for (let attempt = 1; attempt <= attempts; attempt++) {
        signal.throwIfAborted()
        try {
          const service = this.service ??= this.create()
          const intent = mode === 'restart' && attempt > 1 ? 'startup' : mode
          const opened = await service.open(signal, intent, this.quit.signal)
          const active: Active = { ...opened, ended: new AbortController(), checking: false, failedChecks: 0 }
          this.active = active
          active.unsubscribe = active.client.subscribeConnectionStatus(({ status }) => {
            if (this.active !== active || signal.aborted) return
            if (status === 'connected') {
              if (this.status.state === 'reconnecting') void this.checkSupervisor(active, service)
              else this.publish({ state: 'online', version: service.version })
            } else if (this.status.state !== 'reconnecting') {
              this.publish({ state: 'reconnecting', version: service.version })
              this.scheduleCheck(active, service)
            }
          })
          return
        } catch (error) {
          if (error instanceof IdentityConflict || error instanceof VersionConflict || attempt === attempts) throw error
          await delay(retryDelayMs, undefined, { signal })
        }
      }
    }).catch((error: unknown) => { this.failed(error) }).finally(() => { this.transition = undefined })
    return this.transition
  }

  private scheduleCheck(active: Active, service: Service): void {
    this.check = setTimeout(() => { void this.checkSupervisor(active, service) }, lockDelayMs)
  }

  private async checkSupervisor(active: Active, service: Service): Promise<void> {
    if (this.active !== active || active.checking || this.lifetime.signal.aborted) return
    clearTimeout(this.check)
    active.checking = true
    try {
      const lock = await service.running()
      if (this.active !== active || this.closing) return
      if (!lock || !isSameDaemonInstance(lock, active.lock)) {
        await this.begin('recover')
        return
      }
      if (!active.client.isConnected || !lock.listen) {
        active.failedChecks = 0
        this.scheduleCheck(active, service)
        return
      }
      if (!service.matchesRelease(lock, active.client)) throw new VersionConflict()
      active.failedChecks = 0
      active.lock = lock
      this.publish({ state: 'online', version: service.version })
    } catch (error) {
      if (this.active !== active || this.closing) return
      active.failedChecks++
      if (!(error instanceof IdentityConflict || error instanceof VersionConflict) && active.failedChecks < attempts) {
        this.scheduleCheck(active, service)
        return
      }
      await this.disconnect()
      this.failed(error)
    } finally {
      active.checking = false
    }
  }

  private failed(error: unknown): void {
    if (this.lifetime.signal.aborted) return
    if (error instanceof IdentityConflict) {
      this.publish({ state: 'offline', reason: 'identity', logTail: [] })
      return
    }
    const messages = error instanceof LaunchFailure ? error.messages : []
    const tail = messages.length || !this.service ? messages : logTail(this.service.storage.home)
    this.publish({ state: 'offline', reason: 'failed', logTail: tail })
  }

  private async disconnect(): Promise<void> {
    clearTimeout(this.check)
    const active = this.active
    this.active = undefined
    if (!active) return
    active.unsubscribe?.()
    active.ended.abort()
    await active.client.close()
  }

  close(quit: boolean): Promise<void> {
    return this.closing ??= this.finish(quit)
  }

  private async finish(quit: boolean): Promise<void> {
    this.lifetime.abort()
    if (quit) this.quit.abort()
    await this.transition
    const foreign = this.status.state === 'offline' && this.status.reason === 'identity'
    this.publish({ state: 'offline', reason: 'stopped', logTail: [] })
    this.states.close()
    await this.disconnect()
    if (!quit || foreign || !this.service) return
    // Read anew: a newer release may have taken over since this Host last looked.
    const current = await this.service.running()
    if (current && this.service.storage.checkOwnership(current).version === this.service.version) {
      await this.service.stop(current)
    }
  }
}
