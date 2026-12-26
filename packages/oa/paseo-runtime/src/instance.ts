/** Managed daemon-control calls, with ownership checked before credentials or shutdown. */
import { randomUUID } from 'node:crypto'
import { hostname, userInfo } from 'node:os'
import type * as Official from '@getpaseo/server/daemon-control'
import type { createHostClient } from '@getpaseo/client/node'
import { placeCommand } from './commands.ts'
import { supervisorEnvironment } from './environment.ts'
import { privateSupervisor } from './private-server.ts'
import { endpoint, isLocal, type StoreSettings } from './policy.ts'
import { IdentityConflict, ChannelFiles, UnusableDaemon, type PaseoInstallation, type Owner } from './storage.ts'

type Control = Pick<typeof Official, 'readDaemonInstance' | 'startDaemonInstance' | 'stopDaemonInstance'>
type Client = ReturnType<typeof createHostClient>
type Lock = Official.DaemonInstance

/** A structural client lets lifecycle tests disconnect without running a server. */
export interface Connection extends Pick<Client, 'connect' | 'close' | 'subscribeConnectionStatus'> {
  getLastServerInfoMessage(): { serverId: string; version?: string | null } | null
  patchDaemonConfig(config: { providers?: Record<string, StoreSettings>; removeProviders?: string[] }): Promise<unknown>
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
  /** When a running process started, in milliseconds since the epoch, or undefined when that cannot be told. */
  processStartedAt(pid: number): Promise<number | undefined>
  /** Starts a process that stops the daemon after the wait, unless a Host takes it over first. */
  stopLater(home: string, journal: string, waitMs: number): void
  timeoutMs: number
  retries: number
  retryDelayMs: number
}

/** `ps` tells whole seconds, and the clock may be set while a daemon starts. No PID comes round again as fast. */
const startToleranceMs = 5_000

/** An earlier daemon of this home has not gone yet, so another one cannot serve it. Trying again later helps. */
export class StillLeaving extends /* plain-error: Callers catch the class. */ Error {}

/** Says whose process a daemon is, which is all it takes to stop it. Whether a client can use it is another matter.
 * @param owner Journal entry the lock must belong to.
 * @param lock Lock of a running daemon. While its worker starts it names neither listener nor server.
 */
function checkOwnership(owner: Owner | undefined, lock: Lock): asserts owner is Owner {
  const same = owner && owner.stage !== 'stopped' && owner.pid === lock.pid && owner.startedAt === lock.startedAt
  const privateLock = lock.uid === process.getuid?.() && !lock.desktopManaged && lock.pid > 1
  if (!same || !privateLock) {
    throw new IdentityConflict('Daemon ownership mismatch')
  }
  const isOtherServer = lock.serverId && owner.serverId && owner.serverId !== lock.serverId
  if ((lock.listen && lock.listen !== owner.listen) || isOtherServer) {
    throw new IdentityConflict('Daemon endpoint mismatch')
  }
}

/** A single desktop runtime serializes access to this channel. */
export class Instance<C extends Connection> {
  readonly storage: ChannelFiles
  private readonly config: Deployment<C>
  /** Each change goes by what the one before left. */
  private telling: Promise<void> = Promise.resolve()

  constructor(config: Deployment<C>) {
    this.config = config
    this.storage = new ChannelFiles(config)
  }

  /** Say where a command is that the daemon starts agents with.
   * @param name What the daemon calls it.
   * @param path Its absolute path; undefined to look for it.
   */
  placeCommand(name: string, path: string | undefined): void {
    if (path !== undefined) {
      try {
        this.storage.claim()
      } catch (error) {
        if (!(error instanceof IdentityConflict)) throw error
        // Nothing is put in a home that is not ours. The daemon does not start there either, and that tells why.
        return
      }
    }
    placeCommand(this.storage.home, name, path)
  }

  /** Tell the daemon of the places it does not know yet, or by another command. It goes on with what it does meanwhile.
   * @param client Connected daemon.
   */
  tellStores(client: C): Promise<void> {
    const telling = this.telling.then(async () => {
      const { providers, forgotten } = this.storage.untoldStores()
      // In one change the daemon would forget those it is told of in it (paseo 0.22.4 daemon-config-store applySupportedPatch).
      if (forgotten.length > 0) await client.patchDaemonConfig({ removeProviders: forgotten })
      if (Object.keys(providers).length > 0) await client.patchDaemonConfig({ providers })
    })
    this.telling = telling.catch(() => undefined)
    return telling
  }

  /** @param signal Cancellation for the shared startup, independent of any one lease.
   * @returns Connected client and the verified journal entry.
   */
  async open(signal: AbortSignal) {
    const { storage, config } = this
    const running = await this.liveLock()
    const previous = storage.owner()
    if (running) {
      checkOwnership(previous, running)
      try {
        return { ...await this.connect(previous, running, signal), attached: true, recovering: previous.stage === 'pending' }
      } catch (error) {
        if (!(error instanceof UnusableDaemon)) {
          throw error
        }
      }
    }
    if (previous) {
      const deadline = performance.now() + config.timeoutMs
      // A daemon of this installation that no client can use, such as one an earlier release started, would keep its home
      // from every later one.
      const isReleased = running ? await this.stop(previous, deadline, signal) : await this.recover(previous, deadline, signal)
      if (!isReleased) {
        throw new StillLeaving('Previous instance not released')
      }
    }
    const lock = await this.launch(signal)
    const owner = storage.owner()
    checkOwnership(owner, lock)
    try {
      return { ...await this.connect(owner, lock, signal), attached: false, recovering: false }
    } catch (error) {
      if (!(error instanceof UnusableDaemon)) {
        throw error
      }
      // Paseo goes on without its private channel while another daemon of the same home still holds the socket.
      await this.stop(owner, performance.now() + config.timeoutMs, signal)
      throw new StillLeaving('Another daemon still serves this home', { cause: error })
    }
  }

  /** @param owner Journal entry of the daemon.
   * @param lock Its lock.
   * @param signal Cancellation for the shared startup.
   * @returns Connected client and the journal entry, which now names this Host's connection.
   * @throws UnusableDaemon when no client can use the daemon as it is.
   */
  private async connect(owner: Owner, lock: Lock, signal: AbortSignal) {
    const { storage, config: { server, timeoutMs, client: createClient } } = this
    if (owner.version !== server.version) {
      throw new UnusableDaemon('The daemon is of another release')
    }
    if (!lock.listen || !lock.serverId || !lock.ownerEndpoint) {
      throw new UnusableDaemon('The daemon has no private channel')
    }
    storage.verify(owner.listen)
    // Only this socket makes the client the daemon's owner. Its name is bound to this home, so it is never the socket
    // of another daemon of the same user, whose sockets share the directory.
    const channel = storage.ownerChannel(lock.ownerEndpoint)
    const client = createClient(channel, {
      clientId: randomUUID(), clientType: 'cli',
      reconnect: { enabled: false }, connectTimeoutMs: timeoutMs,
    })
    try {
      await client.connect()
      signal.throwIfAborted()
      const info = client.getLastServerInfoMessage()
      if (info?.serverId !== lock.serverId || info.version !== server.version) {
        throw new IdentityConflict('Unexpected server handshake')
      }
      await this.tellStores(client)
      signal.throwIfAborted()
      const { pid, startedAt, version, listen } = owner
      const { serverId } = info
      const online: Owner = { pid, startedAt, version, listen, serverId, ownerEndpoint: channel, stage: 'online' }
      // Also over an earlier Host's request to stop the daemon: `stop-later.mjs` leaves it alone once the journal changed.
      storage.save(online)
      return { client, serverId, owner: online }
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
      home, command, args: [privateSupervisor(server.supervisor, server.version, config.root)], mode: 'managed',
      env: supervisorEnvironment(environment, home, executable), timeoutMs, signal,
      onAcquired: ({ pid, startedAt }) => {
        storage.save({ pid, startedAt, version: server.version, serverId: null, listen, ownerEndpoint: null, stage: 'acquired' })
      },
      onReady: (lock) => {
        const owner = storage.owner()
        checkOwnership(owner, lock)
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
    const lock = await this.readLock()
    if (lock && !await this.isPidReused(lock)) {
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
    if (lock) {
      // Paseo goes by the PID alone, and would stop the process that has it now.
      storage.removeAbandonedLock()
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
    checkOwnership(storage.owner(), lock)
    checkOwnership(owner, lock)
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

  /** @param owner Journal entry.
   * @returns Whether its daemon runs.
   * @throws IdentityConflict when another one runs in this home.
   */
  async isRunning(owner: Owner): Promise<boolean> {
    const lock = await this.liveLock()
    if (!lock) {
      return false
    }
    checkOwnership(owner, lock)
    return true
  }

  /** @returns The running supervisor lock, if any. */
  private async liveLock(): Promise<Lock | null> {
    const lock = await this.readLock()
    return lock && !await this.isPidReused(lock) ? lock : null
  }

  /** A supervisor that crashed leaves its lock, and its PID goes to some other process of the user in time.
   * @param lock Lock whose PID runs.
   * @returns Whether that process started after the lock was written, and so did not write it.
   */
  private async isPidReused(lock: Lock): Promise<boolean> {
    const startedAt = await this.config.processStartedAt(lock.pid)
    return startedAt !== undefined && startedAt > Date.parse(lock.startedAt) + startToleranceMs
  }

  /** Paseo refuses to read a lock it cannot parse, so neither adoption nor cleanup can prove ownership.
   * @returns The lock, if the process it names runs.
   */
  private async readLock(): Promise<Lock | null> {
    try {
      return await this.config.control.readDaemonInstance(this.storage.home)
    } catch (error) {
      throw new IdentityConflict('Unreadable daemon lock', { cause: error })
    }
  }
}
