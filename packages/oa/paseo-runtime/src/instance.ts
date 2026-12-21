/** Managed daemon-control calls, with ownership checked before credentials or shutdown. */
import { randomUUID } from 'node:crypto'
import { hostname, userInfo } from 'node:os'
import type * as Official from '@getpaseo/server/daemon-control'
import type { createHostClient } from '@getpaseo/client/node'
import { supervisorEnvironment } from './environment.ts'
import { endpoint, isLocal } from './policy.ts'
import { IdentityConflict, ChannelFiles, type PaseoInstallation, type Owner } from './storage.ts'

type Control = Pick<typeof Official, 'readDaemonInstance' | 'startDaemonInstance' | 'stopDaemonInstance'>
type Client = ReturnType<typeof createHostClient>
type Lock = Official.DaemonInstance

/** A structural client lets lifecycle tests disconnect without running a server. */
export interface Connection extends Pick<Client, 'connect' | 'close' | 'subscribeConnectionStatus'> {
  getLastServerInfoMessage(): { serverId: string; version?: string | null } | null
  fetchAgents(query: { filter: { statuses: ('initializing' | 'running')[] }; page: { limit: number } }): Promise<{ readonly entries: readonly unknown[] }>
}

/** Deployment inputs. The shell supplies its verified executable and installation identity. */
export interface Deployment<C extends Connection> extends PaseoInstallation {
  report(error: unknown): void
  control: Control
  client: (...args: Parameters<typeof createHostClient>) => C
  server: { supervisor: string; version: string }
  command: string
  executable: 'node' | 'electron'
  environment: NodeJS.ProcessEnv
  /** Starts a process that stops the daemon after the wait, unless a Host takes it over first. */
  stopLater(home: string, journal: string, waitMs: number): void
  timeoutMs: number
  retries: number
  retryDelayMs: number
}

/** @param owner Journal entry the lock must belong to.
 * @param lock Lock of a daemon that is ready.
 * @param version Pinned server version.
 */
function checkLock(owner: Owner | undefined, lock: Lock, version: string): asserts owner is Owner {
  const same = owner && owner.stage !== 'stopped' && owner.pid === lock.pid && owner.startedAt === lock.startedAt
  const privateLock = lock.uid === process.getuid?.() && !lock.desktopManaged && lock.pid > 1
  if (!same || !privateLock || owner.version !== version) {
    throw new IdentityConflict('Daemon ownership mismatch')
  }
  if (lock.listen !== owner.listen || !lock.serverId || (owner.serverId && owner.serverId !== lock.serverId)) {
    throw new IdentityConflict('Daemon endpoint mismatch')
  }
}

/** A single desktop runtime serializes access to this channel. */
export class Instance<C extends Connection> {
  readonly storage: ChannelFiles
  private readonly config: Deployment<C>

  constructor(config: Deployment<C>) {
    this.config = config
    this.storage = new ChannelFiles(config)
  }

  /** @param signal Cancellation for the shared startup, independent of any one lease.
   * @returns Connected client and the verified journal entry.
   */
  async open(signal: AbortSignal) {
    const { storage, config } = this
    const { server, timeoutMs } = config
    let lock = await this.liveLock()
    let owner = storage.owner()
    const attached = !!lock
    if (!lock) {
      if (owner && !await this.recover(owner, performance.now() + timeoutMs, signal)) {
        throw new IdentityConflict('Previous instance not released')
      }
      lock = await this.launch(signal)
      owner = storage.owner()
    }
    checkLock(owner, lock, server.version)
    if (!lock.ownerEndpoint) {
      throw new IdentityConflict('The daemon has no private channel')
    }
    storage.verify(owner.listen)
    // Only this socket makes the client the daemon's owner. Its name is bound to this home, so it is never the socket
    // of another daemon of the same user, whose sockets share the directory.
    const channel = storage.ownerChannel(lock.ownerEndpoint)
    const client = config.client(channel, {
      clientId: randomUUID(), clientType: 'cli',
      reconnect: { enabled: false }, connectTimeoutMs: timeoutMs,
    })
    try {
      await client.connect()
      signal.throwIfAborted()
      const info = client.getLastServerInfoMessage()
      if (info?.serverId !== lock.serverId || info?.version !== server.version) {
        throw new IdentityConflict('Unexpected server handshake')
      }
      const online: Owner = { ...owner, serverId: info.serverId, ownerEndpoint: channel, stage: 'online' }
      const recovering = owner.stage === 'pending'
      if (!recovering) {
        storage.save(online)
      }
      return { client, owner: online, attached, recovering }
    } catch (error) {
      await client.close()
      throw error
    }
  }

  private async launch(signal: AbortSignal) {
    const { storage, config } = this
    const { home } = storage
    const { server, control, environment, command, executable, timeoutMs } = config
    const listen = await endpoint(home)
    signal.throwIfAborted()
    if (!isLocal(home, listen)) {
      throw /* plain-error: The launch stops, whatever the cause. */ new Error('Private port unavailable')
    }
    storage.configure(listen)
    const result = await control.startDaemonInstance({
      home, command, args: [server.supervisor], mode: 'managed',
      env: supervisorEnvironment(environment, home, executable), timeoutMs, signal,
      onAcquired: ({ pid, startedAt }) => {
        storage.save({ pid, startedAt, version: server.version, serverId: null, listen, ownerEndpoint: null, stage: 'acquired' })
      },
      onReady: (lock) => {
        const owner = storage.owner()
        checkLock(owner, lock, server.version)
        if (owner.stage === 'pending') {
          // The Host stops, and what it wrote last is what the later stop goes by.
          return
        }
        // Known before the first connection, so a crash from here on leaves no socket behind.
        storage.save({ ...owner, ownerEndpoint: lock.ownerEndpoint ? storage.ownerChannel(lock.ownerEndpoint) : null })
      },
    })
    if (!result.spawned) {
      throw new IdentityConflict('Another supervisor acquired the directory')
    }
    return result.instance
  }

  /** A dead supervisor can leave a lock, terminal workers or a Unix socket behind.
   * @param owner Last known supervisor from the installation journal.
   * @param deadline Absolute monotonic cutoff.
   * @param signal Cleanup cancellation.
   * @returns Whether the channel is safe to reuse without stopping a live supervisor.
   */
  async recover(owner: Owner, deadline: number, signal: AbortSignal): Promise<boolean> {
    const { storage, config: { control } } = this
    if (await this.liveLock()) {
      return false
    }
    if (storage.released(owner)) {
      return true
    }
    storage.verifyAbandonedLock(owner)
    const timeoutMs = Math.floor(deadline - performance.now())
    signal.throwIfAborted()
    if (timeoutMs <= 0) {
      return false
    }
    // daemon-control compares pid and startedAt again before touching the lock.
    const expected = {
      pid: owner.pid, startedAt: owner.startedAt, listen: owner.listen, serverId: owner.serverId,
      hostname: hostname(), uid: userInfo().uid,
    }
    const result = await control.stopDaemonInstance(storage.home, {
      instance: expected, force: false, keepTerminals: false, timeoutMs,
    })
    if (result.action !== 'not_running' || await this.liveLock()) {
      return false
    }
    await storage.retireSockets(owner, signal)
    return storage.released(owner)
  }

  /** @param owner Previously authenticated supervisor.
   * @param deadline Absolute monotonic cutoff.
   * @param signal Abort before requesting a stop.
   * @returns Whether the supervisor, lock, endpoint and terminal records were released.
   */
  async stop(owner: Owner, deadline: number, signal: AbortSignal) {
    const { storage, config } = this
    const { control } = config
    const lock = await this.liveLock()
    if (!lock) {
      return this.recover(owner, deadline, signal)
    }
    checkLock(storage.owner(), lock, config.server.version)
    checkLock(owner, lock, config.server.version)
    const timeoutMs = Math.floor(deadline - performance.now())
    signal.throwIfAborted()
    if (timeoutMs <= 0) {
      return false
    }
    const result = await control.stopDaemonInstance(storage.home, {
      instance: lock, force: false, keepTerminals: false, timeoutMs,
    })
    if (result.forced || result.pid !== owner.pid) {
      return false
    }
    return !(await this.liveLock()) && storage.released(owner)
  }

  /** Paseo refuses to read a lock it cannot parse, so neither adoption nor cleanup can prove ownership.
   * @returns The running supervisor lock, if any.
   */
  private async liveLock(): Promise<Lock | null> {
    try {
      return await this.config.control.readDaemonInstance(this.storage.home)
    } catch (error) {
      throw new IdentityConflict('Unreadable daemon lock', { cause: error })
    }
  }
}
