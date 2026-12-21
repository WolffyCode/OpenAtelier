/** Installation-scoped durable ownership. Nothing in the daemon directory proves ownership by itself. */
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createConnection } from 'node:net'
import { lstatSync, unlinkSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync, type Stats } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import type { ShutdownReason } from '@deepseek-ai/dsh-workspace'
import { preparePaseoHome } from './environment.ts'
import { isObject, parseObject } from './json.ts'
import { checkedClaudeSettings, type ClaudeSettings, isLocal, privateConfig } from './policy.ts'

const formatVersion = 1
const mode = 0o600
const unsafe = 0o077
const directoryMode = 0o700
const lockName = 'paseo.pid'
const stages = ['acquired', 'online', 'pending', 'stopped'] as const
const shutdownReasons = ['quit', 'update', 'replace', 'dispose'] as const satisfies readonly ShutdownReason[]

/** The shell supplies a stable identity across upgrades. */
export interface PaseoInstallation {
  /**
   * Canonical channel data root from the desktop identity. It holds the `oa-root.json` marker,
   * the private `paseo/` home and the `oa/contract/` ownership journal.
   */
  root: string
  /** Desktop channel recorded in the root marker. A different channel refuses to start. */
  channel: string
  /**
   * Installation identifier that stays the same across upgrades.
   * A journal written under another identifier is never adopted or stopped.
   */
  installationId: string
  /** Settings the private daemon gives Claude Code. Without them it uses the command's own account and models. */
  claude?: ClaudeSettings
}

/** A pending record belongs to one supervisor lifetime. */
export interface Owner {
  pid: number
  startedAt: string
  serverId: string | null
  version: string
  listen: string
  stage: 'acquired' | 'online' | 'pending' | 'stopped'
  reason?: ShutdownReason
}

/** Identity mismatches forbid both attaching and stopping. */
export class IdentityConflict extends /* plain-error: Callers catch the class. */ Error {
  readonly code = 'conflict'
}

function privateDirectory(path: string) {
  const stats = lstatSync(path, { throwIfNoEntry: false })
  if (!stats) {
    mkdirSync(path, { mode: directoryMode })
    return
  }
  if (!stats.isDirectory() || stats.uid !== process.getuid?.() || (stats.mode & unsafe)) {
    throw new IdentityConflict('Unsafe ownership directory')
  }
}

function read(path: string): unknown {
  const stats = lstatSync(path, { throwIfNoEntry: false })
  if (!stats) {
    return undefined
  }
  const owned = stats.uid === process.getuid?.() && !(stats.mode & unsafe)
  if (!owned || !stats.isFile() || stats.nlink !== 1) {
    throw new IdentityConflict('Unsafe daemon metadata')
  }
  const value: unknown = JSON.parse(readFileSync(path, 'utf8'))
  return value
}

function isText(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

/** @param value Journal entry read back from disk.
 * @returns The owner when every field a later lock comparison reads is well formed.
 */
function parseOwner(value: unknown): Owner | undefined {
  if (!isObject(value)) {
    return undefined
  }
  const { pid, startedAt, serverId, version, listen } = value
  const stage = stages.find(item => item === value.stage)
  const reason = shutdownReasons.find(item => item === value.reason)
  const isProcess = typeof pid === 'number' && Number.isSafeInteger(pid) && pid > 1
  const beforeHandshake = stage === 'acquired' || stage === 'stopped'
  const hasServer = isText(serverId) || (serverId === null && beforeHandshake)
  const hasReason = value.reason === undefined || reason !== undefined
  if (!stage || !isProcess || !isText(startedAt) || !isText(version) || typeof listen !== 'string' || !hasServer || !hasReason) {
    return undefined
  }
  const owner: Owner = { pid, startedAt, serverId, version, listen, stage }
  return reason ? { ...owner, reason } : owner
}

function write(path: string, value: object) {
  const temp = path + '.' + randomUUID()
  writeFileSync(temp, JSON.stringify(value) + '\n', { flag: 'wx', mode, flush: true })
  renameSync(temp, path)
}

/** Owns channel validation, config publication and recovery journal. */
export class ChannelFiles {
  readonly home: string
  private readonly record: string
  private readonly config: string
  private readonly identity: object
  private readonly claude: ClaudeSettings | undefined

  constructor(installation: PaseoInstallation) {
    const { root, channel, installationId } = installation
    // Checked before any directory or file is made, so a refused setting leaves nothing behind.
    this.claude = installation.claude === undefined ? undefined : checkedClaudeSettings(installation.claude)
    this.home = preparePaseoHome(root, channel)
    const oa = join(root, 'oa')
    privateDirectory(oa)
    const contract = join(oa, 'contract')
    privateDirectory(contract)
    if (!installationId.trim()) {
      throw new IdentityConflict('Missing installation identity')
    }
    this.identity = { formatVersion, installationId, channel, home: 'paseo' }
    this.record = join(contract, 'paseo-instance.json')
    this.config = join(this.home, 'config.json')
  }

  /** @returns Verified journal, including a completed installation's last endpoint. */
  owner(): Owner | undefined {
    const record = read(this.record)
    if (record === undefined) {
      if (readdirSync(this.home).length) {
        throw new IdentityConflict('Unclaimed daemon directory')
      }
      return undefined
    }
    if (!isObject(record) || !isDeepStrictEqual(record.identity, this.identity)) {
      throw new IdentityConflict('Wrong daemon installation')
    }
    const owner = parseOwner(record.owner)
    if (!owner) {
      throw new IdentityConflict('Invalid ownership record')
    }
    if (!isLocal(this.home, owner.listen)) {
      throw new IdentityConflict('Wrong daemon installation')
    }
    return owner
  }

  /** @param owner Authenticated generation to fence against replacement.
   * @param reason Desktop shutdown request.
   * @returns Whether this generation still owns the journal.
   */
  markPending(owner: Owner, reason: ShutdownReason): boolean {
    const current = this.owner()
    if (current?.pid !== owner.pid || current.startedAt !== owner.startedAt ||
        current.serverId !== owner.serverId || current.listen !== owner.listen ||
        current.version !== owner.version || current.stage === 'stopped') {
      return false
    }
    this.save({ ...owner, stage: 'pending', reason })
    return true
  }

  /** @param owner Last verified phase or in-progress shutdown. */
  save(owner: Owner): void {
    write(this.record, { identity: this.identity, owner })
  }

  /** @param listen Endpoint selected while no daemon owns the lock. */
  configure(listen: string): void {
    write(this.config, privateConfig(listen, this.claude))
  }

  /** @param listen Listener reported by the owned lock. */
  verify(listen: string): void {
    if (!isDeepStrictEqual(read(this.config), privateConfig(listen, this.claude))) {
      throw new IdentityConflict('Private daemon policy changed')
    }
  }

  /** Reject unrelated or redirected locks even when daemon-control reports no live owner.
   * @param owner Installation journal identity.
   */
  verifyAbandonedLock(owner: Owner): void {
    const path = join(this.home, lockName)
    const stats = this.lockStats()
    if (!stats) {
      return
    }
    // Paseo creates the PID file using the process umask, not its credential file mode.
    if (!stats.isFile() || stats.nlink !== 1 || stats.uid !== process.getuid?.()) {
      throw new IdentityConflict('Unsafe daemon lock')
    }
    let lock: Record<string, unknown> | undefined
    try {
      lock = parseObject(readFileSync(path, 'utf8'))
    } catch (error) {
      throw new IdentityConflict('Unreadable daemon lock', { cause: error })
    }
    const isOwnLock = lock !== undefined && lock.pid === owner.pid && lock.startedAt === owner.startedAt
      && lock.uid === stats.uid && !lock.desktopManaged
    if (!isOwnLock) {
      throw new IdentityConflict('Abandoned lock does not belong to this installation')
    }
  }

  /** Paseo reads an empty lock as abandoned mid-write and deletes it on its next acquisition
   * (`pid-lock.ts` readPidLock and removeEmptyPidLock), so only a non-empty file names an owner.
   * @returns The lock entry when it can name an owner.
   */
  private lockStats(): Stats | undefined {
    const stats = lstatSync(join(this.home, lockName), { throwIfNoEntry: false })
    return stats?.size ? stats : undefined
  }

  /** The upstream stop path releases an orphaned PID file but leaves the Unix socket.
   * @param owner Previously verified supervisor identity.
   * @param signal Cleanup deadline.
   */
  async retireSocket(owner: Owner, signal: AbortSignal): Promise<void> {
    const path = join(this.home, 'daemon.sock')
    const before = lstatSync(path, { throwIfNoEntry: false })
    if (!before || owner.listen !== path) {
      return
    }
    if (!before.isSocket() || before.uid !== process.getuid?.()) {
      throw new IdentityConflict('Unsafe daemon socket')
    }
    const probe = createConnection({ path, signal })
    try {
      await once(probe, 'connect')
      throw new IdentityConflict('Private endpoint still listening')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ECONNREFUSED') {
        throw error
      }
    } finally {
      probe.destroy()
    }
    signal.throwIfAborted()
    const after = lstatSync(path)
    if (before.ino !== after.ino || before.dev !== after.dev || this.lockStats()) {
      throw new IdentityConflict('Endpoint changed during cleanup')
    }
    unlinkSync(path)
  }

  /** @param owner Previously verified process.
   * @returns Whether the supervisor lock, listener and terminal worker records are gone.
   */
  released(owner: Owner): boolean {
    const terminals = join(this.home, 'terminal-worker')
    if (lstatSync(terminals, { throwIfNoEntry: false })) {
      privateDirectory(terminals)
      if (readdirSync(terminals).some(name => name.endsWith('.json'))) {
        return false
      }
    }
    const socket = join(this.home, 'daemon.sock')
    const hasSocket = owner.listen === socket && lstatSync(socket, { throwIfNoEntry: false })
    return !hasSocket && !this.lockStats()
  }
}
