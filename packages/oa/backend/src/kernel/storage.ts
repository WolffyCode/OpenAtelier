/** Only the desktop owns the supervisor record; the daemon owns its config after creation. */
import { createHash, randomUUID } from 'node:crypto'
import { linkSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { basename, dirname, isAbsolute, join } from 'node:path'
import type { DaemonInstance } from '@getpaseo/server/daemon-control'
import type { ProviderOverride } from '@openatelier/backend-contract'
import { isObject, parseObject } from './json.ts'

const privateFile = 0o600
const privateDirectory = 0o700
const otherPermissions = 0o077
const maxSocketBytes = 103
const channelHashLength = 16
const rootFormat = 1

/** A different installation must neither use nor stop this process. */
export class IdentityConflict extends /* plain-error: Callers distinguish refused ownership from transient failures. */ Error {}

/** Stable deployment identity, independent of software updates. */
export interface Installation {
  root: string
  channel: string
  installationId: string
}

/** The worker may not yet have published a server id at lock acquisition. */
export interface Owner {
  pid: number
  startedAt: string
  version: string
  serverId: string | null
}

/** Which supervisor holds or held the lock. */
export type LockHolder = Pick<Owner, 'pid' | 'startedAt'>

interface Launch {
  launchingAt: number
  version: string
  /** A supervisor of ours that is gone. Its lock stays on disk until the launched one replaces it. */
  abandoned?: LockHolder
}

function requireDirectory(path: string): void {
  const stats = lstatSync(path)
  if (!stats.isDirectory() || stats.uid !== process.getuid?.() || (stats.mode & otherPermissions)) {
    throw new IdentityConflict('Unsafe private directory')
  }
}

function regularFile(path: string, privateOnly = true) {
  const stats = lstatSync(path, { throwIfNoEntry: false })
  if (!stats) return undefined
  const owned = stats.uid === process.getuid?.() && (!privateOnly || !(stats.mode & otherPermissions))
  if (!owned || !stats.isFile() || stats.nlink !== 1) throw new IdentityConflict('Unsafe daemon metadata')
  return stats
}

function read(path: string, privateOnly = true) {
  if (!regularFile(path, privateOnly)) return undefined
  try {
    const record = parseObject(readFileSync(path, 'utf8'))
    if (record) return record
  } catch (error) {
    throw new IdentityConflict('Unreadable daemon metadata', { cause: error })
  }
  throw new IdentityConflict('Invalid daemon metadata')
}

function publish(path: string, data: object, replace: boolean): void {
  const temp = `${path}.${randomUUID()}`
  writeFileSync(temp, JSON.stringify(data, null, 2) + '\n', { flag: 'wx', mode: privateFile, flush: true })
  try {
    if (replace) renameSync(temp, path)
    else linkSync(temp, path)
  } finally {
    if (lstatSync(temp, { throwIfNoEntry: false })) unlinkSync(temp)
  }
}

/** Private files for a single channel. No lock alone establishes ownership. */
export class ChannelFiles {
  readonly home: string
  readonly listen: string
  readonly record: string
  private readonly installation: Installation

  /** @param root Application data directory.
   * @returns The daemon's directory, also known before startup.
   */
  static homeAt(root: string): string {
    return join(root, 'paseo')
  }

  constructor(installation: Installation) {
    const { root, channel, installationId } = installation
    if (!isAbsolute(root) || realpathSync(root) !== root || !channel || !installationId.trim()) {
      throw new IdentityConflict('Missing desktop identity')
    }
    requireDirectory(root)
    const marker = read(join(root, 'oa-root.json'))
    if (marker?.channel !== channel || marker.formatVersion !== rootFormat) {
      throw new IdentityConflict('Desktop identity mismatch')
    }
    this.installation = installation
    this.record = join(root, 'paseo-owner.json')
    this.home = ChannelFiles.homeAt(root)
    this.listen = join(this.home, 'daemon.sock')
    // Node silently truncates an oversized Unix socket name on macOS.
    if (Buffer.byteLength(this.listen) > maxSocketBytes) throw new IdentityConflict('Private socket path is too long')
    mkdirSync(this.home, { recursive: true, mode: privateDirectory })
    requireDirectory(this.home)
  }

  /** Never replace the daemon's provider settings, profiles or other subsequent changes.
   * @param providers Initial provider definitions, empty for a new desktop installation.
   */
  configure(providers: Record<string, ProviderOverride> = {}): void {
    const path = join(this.home, 'config.json')
    if (!lstatSync(path, { throwIfNoEntry: false })) {
      const off = { enabled: false }
      try {
        publish(path, {
          daemon: { listen: this.listen, relay: off, usage: off },
          features: { webUi: off, dictation: off, voiceMode: off },
          pluginsEnabled: false,
          agents: { providers: { copilot: off, opencode: off, pi: off, omp: off, mock: off, 'mock-slow': off, ...providers } },
        }, false)
        return
      } catch (error) {
        // A concurrent Host may have published first. Verify its config exactly as on takeover.
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      }
    }
    const existing = read(path)
    if (!isObject(existing?.daemon) || existing.daemon.listen !== this.listen) {
      throw new IdentityConflict('Expected the private listener')
    }
  }

  /**
   * @param version Release being launched. The process can outlive the Host before the first lock read.
   * @param launchingAt Before the directory was found free. Another Host of ours may have launched since, and its lock is ours.
   * @param abandoned Whose lock was found there.
   */
  beginLaunch(version: string, launchingAt: number, abandoned: LockHolder | undefined): void {
    const { channel, installationId } = this.installation
    this.owner()
    publish(this.record, { channel, installationId, launchingAt, version, ...abandoned ? { abandoned } : {} }, true)
  }

  /** @returns The installation's launch intent or last confirmed supervisor. */
  owner(): Owner | Launch | undefined {
    const record = read(this.record)
    if (!record) return undefined
    const { installationId, channel, pid, startedAt, version, serverId } = record
    if (installationId !== this.installation.installationId || channel !== this.installation.channel) {
      throw new IdentityConflict('Wrong daemon installation')
    }
    if (typeof version !== 'string' || !version) throw new IdentityConflict('Missing supervisor version')
    if ('launchingAt' in record) {
      const { launchingAt } = record
      if (typeof launchingAt !== 'number' || !Number.isSafeInteger(launchingAt) || launchingAt <= 0) {
        throw new IdentityConflict('Invalid launch time')
      }
      const { abandoned } = record
      if (!isObject(abandoned)) return { launchingAt, version }
      if (typeof abandoned.pid !== 'number' || typeof abandoned.startedAt !== 'string') {
        throw new IdentityConflict('Invalid launch record')
      }
      return { launchingAt, version, abandoned: { pid: abandoned.pid, startedAt: abandoned.startedAt } }
    }
    if (typeof pid !== 'number' || !Number.isSafeInteger(pid) || pid <= 1 ||
        typeof startedAt !== 'string' || !Number.isFinite(Date.parse(startedAt)) ||
        !(serverId === null || typeof serverId === 'string' && serverId)) {
      throw new IdentityConflict('Invalid supervisor record')
    }
    return { pid, startedAt, version, serverId }
  }

  /** @param lock Lock acquired by our child, or verified again at readiness.
   * @param version Release with which this supervisor was launched.
   */
  save(lock: DaemonInstance, version: string): void {
    const { channel, installationId } = this.installation
    const { pid, startedAt, serverId } = lock
    publish(this.record, { channel, installationId, pid, startedAt, version, serverId: serverId ?? null }, true)
  }

  /** @param lock Supervisor lock; workers can temporarily clear both listener and id.
   * @returns Matching installation record. Version differences alone don't disprove ownership.
   */
  checkOwnership(lock: DaemonInstance): Owner {
    const owner = this.matchLock(lock)
    if ('launchingAt' in owner) {
      this.save(lock, owner.version)
      return { pid: lock.pid, startedAt: lock.startedAt, serverId: lock.serverId ?? null, version: owner.version }
    }
    return owner
  }

  private matchLock(lock: DaemonInstance | Record<string, unknown>) {
    const owner = this.owner()
    const { pid, startedAt, serverId, ownerEndpoint } = lock
    if (!owner || lock.uid !== process.getuid?.() || lock.desktopManaged ||
        typeof pid !== 'number' || !Number.isSafeInteger(pid) || pid <= 1 ||
        typeof startedAt !== 'string' || !Number.isFinite(Date.parse(startedAt)) ||
        (lock.listen !== null && lock.listen !== this.listen) ||
        (ownerEndpoint !== undefined && (typeof ownerEndpoint !== 'string' || !this.isOwnChannel(ownerEndpoint)))) {
      throw new IdentityConflict('Daemon ownership mismatch')
    }
    if ('launchingAt' in owner) {
      requireDirectory(this.home)
      const config = read(join(this.home, 'config.json'))
      // The worker has not yet published a listener when its supervisor first acquires the lock.
      const isAbandoned = owner.abandoned?.pid === pid && owner.abandoned.startedAt === startedAt
      const isExpected = isAbandoned || Date.parse(startedAt) >= owner.launchingAt
      if (!isExpected || !isObject(config?.daemon) || config.daemon.listen !== this.listen) {
        throw new IdentityConflict('Lock does not match the intended launch')
      }
      return owner
    }
    if (owner.pid !== pid || owner.startedAt !== startedAt || (serverId && owner.serverId && serverId !== owner.serverId)) {
      throw new IdentityConflict('Daemon ownership mismatch')
    }
    return owner
  }

  private isOwnChannel(path: string): boolean {
    const digest = createHash('sha256').update(this.home).digest('hex').slice(0, channelHashLength)
    return isAbsolute(path) && basename(path) === `owner-${digest}.sock`
  }

  /** @param path Owner endpoint published by the supervisor.
   * @returns The private socket for this exact home. Ordinary listeners are not owner channels.
   */
  ownerChannel(path: string): string {
    if (!this.isOwnChannel(path)) throw new IdentityConflict('Wrong owner endpoint')
    requireDirectory(dirname(path))
    const socket = lstatSync(path)
    if (!socket.isSocket() || socket.uid !== process.getuid?.() || (socket.mode & otherPermissions)) {
      throw new IdentityConflict('Unsafe owner endpoint')
    }
    return path
  }

  /** Paseo creates its PID file under the process umask, inside the private home.
   * @returns A regular lock file, when present.
   */
  lockStats() {
    return regularFile(join(this.home, 'paseo.pid'), false)
  }

  /** daemon-control hides stale locks. Refuse a foreign one before letting it acquire the directory.
   * @param reused PID known to have been recycled, when the official PID-only check still sees a live process.
   * @returns Whose lock stays there.
   */
  verifyAbandonedLock(reused?: DaemonInstance): LockHolder | undefined {
    const before = this.lockStats()
    if (!before?.size) return undefined
    const path = join(this.home, 'paseo.pid')
    const lock = read(path, false)
    if (!lock) return undefined
    const owner = this.matchLock(lock)
    if (!reused) return { pid: Number(lock.pid), startedAt: String(lock.startedAt) }
    const after = this.lockStats()
    if ('launchingAt' in owner || reused.pid !== owner.pid || reused.startedAt !== owner.startedAt ||
        after?.dev !== before.dev || after.ino !== before.ino) {
      throw new IdentityConflict('Lock changed during recovery')
    }
    unlinkSync(path)
    return undefined
  }
}
