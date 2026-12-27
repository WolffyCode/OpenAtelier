/** Detached supervisor ownership is independent of the Host's connection lifetime. */
import { setTimeout as delay } from 'node:timers/promises'
import { DaemonInstanceError, isSameDaemonInstance, type DaemonInstance } from '@getpaseo/server/daemon-control'
import type * as Official from '@getpaseo/server/daemon-control'
import { failureMessages } from './diagnostics.ts'
import { placeCommand, type Command } from './commands.ts'
import { supervisorLaunch } from './environment.ts'
import { privateSupervisor } from './private-server.ts'
import { processStartedAt } from './process-start.ts'
import { ChannelFiles, IdentityConflict, type Installation, type LockHolder } from './storage.ts'

interface Connection {
  connect(): Promise<void>
  close(): Promise<void>
  getLastServerInfoMessage(): { serverId: string; version?: string | null } | null
}

interface Deployment<C extends Connection> extends Installation {
  command: string
  commands?: Readonly<Record<string, Command>>
  executable: 'node' | 'electron'
  environment: NodeJS.ProcessEnv
  timeoutMs: number
  server: { supervisor: string; version: string }
  control: Pick<typeof Official, 'readDaemonInstance' | 'waitForDaemonReady' | 'startDaemonInstance' | 'stopDaemonInstance'>
  client(channel: string): C
}

// ps reports whole seconds and the clock can change while a supervisor starts.
const startToleranceMs = 5_000
const acquisitionRetryMs = 250
// A supervisor stamps its lock some moments before the file is there to be seen.
const acquisitionMarginMs = 1_000

/** A different release may take over while this Host is disconnected. */
export class VersionConflict extends /* plain-error: An unattended recovery must yield to a different release. */ Error {
  constructor() {
    super('Supervisor runs a different release')
  }
}

/** The control API embeds raw logs in its error message. Only expose the code and filtered messages. */
export class LaunchFailure extends /* plain-error: Lifecycle diagnostics distinguish daemon startup failures. */ Error {
  readonly messages: string[]

  constructor(error: DaemonInstanceError) {
    super(error.code)
    this.messages = failureMessages(error.message)
  }
}

/** The kernel serializes opens and explicit stops for one installation. */
export class Instance<C extends Connection> {
  readonly storage: ChannelFiles
  private readonly deployment: Deployment<C>
  private unconfirmed: LaunchFailure | undefined
  /** Whose lock the last look found without its process. */
  private abandoned: LockHolder | undefined

  constructor(deployment: Deployment<C>) {
    this.deployment = deployment
    this.storage = new ChannelFiles(deployment)
  }

  get version() { return this.deployment.server.version }

  /** @returns A verified live supervisor or null if no such process remains. */
  async running(): Promise<DaemonInstance | null> {
    const { storage, deployment: { control } } = this
    storage.lockStats()
    this.abandoned = undefined
    const lock = await control.readDaemonInstance(storage.home)
    if (!lock) {
      this.abandoned = storage.verifyAbandonedLock()
      return null
    }
    storage.checkOwnership(lock)
    const startedAt = await processStartedAt(lock.pid)
    if (startedAt !== undefined && startedAt > Date.parse(lock.startedAt) + startToleranceMs) {
      // daemon-control would otherwise signal the unrelated process now using the same PID.
      storage.verifyAbandonedLock(lock)
      return null
    }
    return lock
  }

  /** @param expected Exact supervisor requested by the caller, not any replacement that appeared since.
   * @returns After daemon-control confirms exit and releases the lock.
   */
  async stop(expected: DaemonInstance): Promise<void> {
    const lock = await this.running()
    if (!lock) return
    if (!isSameDaemonInstance(lock, expected)) throw new IdentityConflict('Supervisor changed before shutdown')
    const { control, timeoutMs } = this.deployment
    const result = await control.stopDaemonInstance(this.storage.home, {
      instance: lock, timeoutMs, keepTerminals: false, force: false,
    })
    if (result.forced || (result.pid !== null && result.pid !== expected.pid) || await this.running()) {
      throw new IdentityConflict('Supervisor shutdown not confirmed')
    }
  }

  private publishCommands(): void {
    for (const [name, launch] of Object.entries(this.deployment.commands ?? {})) {
      placeCommand(this.storage.home, name, launch)
    }
  }

  /** @param signal Ends this Host's wait for a connection, not an in-progress launch.
   * @param mode Only application startup or an explicit restart may replace a different release.
   * @param quit Cancels the spawned child on application exit only. Omit for a non-cancellable launch.
   * @returns One connected client and its supervisor lock. Closing the client does not stop the supervisor.
   */
  async open(signal: AbortSignal, mode: 'startup' | 'recover' | 'restart' = 'startup', quit?: AbortSignal) {
    const { storage, deployment } = this
    const { server, control, timeoutMs } = deployment
    signal.throwIfAborted()
    let lookedAt = Date.now()
    let running = await this.running()
    // DAEMON_NOT_READY leaves the child alive. Retrying must look for its lock, not spawn another one.
    if (!running && this.unconfirmed && mode !== 'restart') {
      await delay(acquisitionRetryMs, undefined, { signal })
      running = await this.running()
      if (!running) throw this.unconfirmed
    }
    this.unconfirmed = undefined
    if (running) {
      const owner = storage.checkOwnership(running)
      if (owner.version === server.version) {
        this.publishCommands()
        const ready = await control.waitForDaemonReady(storage.home, { instance: running, timeoutMs, signal })
        const client = await this.connect(ready, signal)
        if (client) return { client, lock: ready }
      }
      if (mode === 'recover') throw new VersionConflict()
      signal.throwIfAborted()
      lookedAt = Date.now()
      await this.stop(running)
    }
    signal.throwIfAborted()
    storage.configure()
    const supervisor = privateSupervisor(server.supervisor, server.version, deployment.root)
    storage.beginLaunch(server.version, lookedAt - acquisitionMarginMs, this.abandoned)
    this.publishCommands()
    let result
    try {
      result = await control.startDaemonInstance({
        ...supervisorLaunch(deployment.environment, storage.home, deployment.executable),
        command: deployment.command, args: [supervisor], timeoutMs, ...(quit ? { signal: quit } : {}),
        onAcquired: (lock) => { storage.save(lock, server.version) },
        onReady: (lock) => {
          storage.checkOwnership(lock)
          storage.save(lock, server.version)
        },
      })
    } catch (error) {
      if (!(error instanceof DaemonInstanceError)) throw error
      const failure = new LaunchFailure(error)
      if (error.code === 'DAEMON_NOT_READY') this.unconfirmed = failure
      throw failure
    }
    let lock = result.instance
    if (!result.spawned) {
      // The winner can own the PID lock just before its Host publishes the record.
      await delay(acquisitionRetryMs, undefined, { signal })
      const winner = await this.running()
      if (!winner || !isSameDaemonInstance(winner, lock)) throw new IdentityConflict('Launch winner changed')
      if (storage.checkOwnership(winner).version !== server.version) throw new VersionConflict()
      lock = await control.waitForDaemonReady(storage.home, { instance: winner, timeoutMs, signal })
    }
    const client = await this.connect(lock, signal)
    if (!client) {
      if (!result.spawned || mode === 'recover') throw new VersionConflict()
      await this.stop(lock)
      throw new IdentityConflict('Installed supervisor reported an unexpected release')
    }
    return { client, lock }
  }

  /** @param lock Fresh, live lock for the current transport.
   * @param client Client that received the hello.
   * @returns Whether both the owner record and the handshake match the installed release.
   */
  matchesRelease(lock: DaemonInstance, client: C): boolean {
    const owner = this.storage.checkOwnership(lock)
    const info = client.getLastServerInfoMessage()
    if (!lock.serverId || info?.serverId !== lock.serverId || !info.version) {
      throw new IdentityConflict('Unexpected server handshake')
    }
    return owner.version === this.version && info.version === this.version
  }

  private async connect(lock: DaemonInstance, signal: AbortSignal): Promise<C | null> {
    const { storage, deployment } = this
    const owner = storage.checkOwnership(lock)
    if (!lock.listen || !lock.serverId || !lock.ownerEndpoint) throw new IdentityConflict('Missing private channel')
    signal.throwIfAborted()
    const client = deployment.client(storage.ownerChannel(lock.ownerEndpoint))
    const opening = AbortSignal.any([signal, AbortSignal.timeout(deployment.timeoutMs)])
    const cancelled = Promise.withResolvers<never>()
    const cancel = () => { cancelled.reject(opening.reason) }
    opening.addEventListener('abort', cancel, { once: true })
    try {
      await Promise.race([client.connect(), cancelled.promise])
      signal.throwIfAborted()
      if (this.matchesRelease(lock, client)) {
        if (!owner.serverId) storage.save(lock, this.version)
        return client
      }
    } catch (error) {
      await client.close()
      throw error
    } finally {
      opening.removeEventListener('abort', cancel)
    }
    await client.close()
    return null
  }
}
