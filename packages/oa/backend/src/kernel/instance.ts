/** Detached supervisor ownership is independent of the Host's connection lifetime. */
import { DaemonInstanceError, isSameDaemonInstance, type DaemonInstance } from '@getpaseo/server/daemon-control'
import type * as Official from '@getpaseo/server/daemon-control'
import { failureMessages } from './diagnostics.ts'
import { placeCommand, type Command } from './commands.ts'
import { supervisorLaunch } from './environment.ts'
import { privateSupervisor } from './private-server.ts'
import { processStartedAt } from './process-start.ts'
import { ChannelFiles, IdentityConflict, type Installation } from './storage.ts'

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

  constructor(deployment: Deployment<C>) {
    this.deployment = deployment
    this.storage = new ChannelFiles(deployment)
  }

  get version() { return this.deployment.server.version }

  /** @returns A verified live supervisor or null if no such process remains. */
  async running(): Promise<DaemonInstance | null> {
    const { storage, deployment: { control } } = this
    storage.lockStats()
    const lock = await control.readDaemonInstance(storage.home)
    if (!lock) {
      storage.verifyAbandonedLock()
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

  /** @param signal Aborts startup, never an already running supervisor.
   * @param mode Only application startup or an explicit restart may replace a different release.
   * @returns One connected client and its supervisor lock. Closing the client does not stop the supervisor.
   */
  async open(signal: AbortSignal, mode: 'startup' | 'recover' = 'startup') {
    const { storage, deployment } = this
    const { server, control, timeoutMs } = deployment
    signal.throwIfAborted()
    const running = await this.running()
    // A surviving supervisor keeps this directory on PATH after an application update.
    for (const [name, launch] of Object.entries(deployment.commands ?? {})) {
      placeCommand(storage.home, name, launch)
    }
    if (running) {
      const owner = storage.checkOwnership(running)
      if (owner.version === server.version) {
        const ready = await control.waitForDaemonReady(storage.home, { instance: running, timeoutMs, signal })
        const client = await this.connect(ready, signal)
        if (client) return { client, lock: ready }
      }
      if (mode === 'recover') throw new VersionConflict()
      signal.throwIfAborted()
      await this.stop(running)
    }
    signal.throwIfAborted()
    storage.configure()
    const supervisor = privateSupervisor(server.supervisor, server.version, deployment.root)
    storage.beginLaunch(server.version)
    let result
    try {
      result = await control.startDaemonInstance({
        ...supervisorLaunch(deployment.environment, storage.home, deployment.executable),
        // Cancelling a managed launch signals the child. Plugin disposal must let it finish instead.
        command: deployment.command, args: [supervisor], timeoutMs,
        onAcquired: (lock) => { storage.save(lock, server.version) },
        onReady: (lock) => {
          storage.checkOwnership(lock)
          storage.save(lock, server.version)
        },
      })
    } catch (error) {
      if (error instanceof DaemonInstanceError) throw new LaunchFailure(error)
      throw error
    }
    if (!result.spawned) throw new IdentityConflict('Another supervisor acquired the directory')
    const lock = result.instance
    const client = await this.connect(lock, signal)
    if (!client) {
      if (mode === 'recover') throw new VersionConflict()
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
