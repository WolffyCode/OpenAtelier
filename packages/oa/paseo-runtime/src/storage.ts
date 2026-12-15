/** Installation-scoped durable ownership. Nothing in the daemon directory proves ownership by itself. */
import { randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import type { ShutdownReason } from '@deepseek-ai/dsh-workspace'
import { preparePaseoHome } from './environment.ts'
import { isLocal, privateConfig } from './policy.ts'

const formatVersion = 1
const mode = 0o600
const unsafe = 0o077
const directoryMode = 0o700

/** The shell supplies a stable identity across upgrades. */
export interface Installation {
  root: string
  channel: string
  installationId: string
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
export class IdentityConflict extends Error {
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

function read(path: string) {
  const stats = lstatSync(path, { throwIfNoEntry: false })
  if (!stats) {
    return undefined
  }
  const owned = stats.uid === process.getuid?.() && !(stats.mode & unsafe)
  if (!owned || !stats.isFile() || stats.nlink !== 1) {
    throw new IdentityConflict('Unsafe daemon metadata')
  }
  return JSON.parse(readFileSync(path, 'utf8'))
}

function write(path: string, value: object) {
  const temp = path + '.' + randomUUID()
  writeFileSync(temp, JSON.stringify(value) + '\n', { flag: 'wx', mode, flush: true })
  renameSync(temp, path)
}

/** Owns channel validation, config publication and recovery journal. */
export class Storage {
  readonly home: string
  private readonly record: string
  private readonly config: string
  private readonly identity: object

  constructor(installation: Installation) {
    const { root, channel, installationId } = installation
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
    if (!isDeepStrictEqual(record?.identity, this.identity) || !isLocal(this.home, record.owner?.listen)) {
      throw new IdentityConflict('Wrong daemon installation')
    }
    const owner = record.owner
    const valid = ['acquired', 'online', 'pending', 'stopped'].includes(owner.stage)
      && Number.isSafeInteger(owner.pid) && owner.pid > 1
      && typeof owner.startedAt === 'string' && owner.startedAt.length > 0
      && typeof owner.version === 'string' && owner.version.length > 0
      && (owner.stage === 'acquired' || owner.stage === 'stopped' || typeof owner.serverId === 'string' && owner.serverId.length > 0)
    if (!valid) {
      throw new IdentityConflict('Invalid ownership record')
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
    write(this.config, privateConfig(listen))
  }

  /** @param listen Listener reported by the owned lock. */
  verify(listen: string): void {
    if (!isDeepStrictEqual(read(this.config), privateConfig(listen))) {
      throw new IdentityConflict('Private daemon policy changed')
    }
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
    const lock = join(this.home, 'paseo.pid')
    const socket = join(this.home, 'daemon.sock')
    const hasSocket = owner.listen === socket && lstatSync(socket, { throwIfNoEntry: false })
    return !hasSocket && !lstatSync(lock, { throwIfNoEntry: false })
  }
}
