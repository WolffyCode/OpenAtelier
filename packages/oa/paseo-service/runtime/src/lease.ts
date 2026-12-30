/** The worker and its parent verify the original private file identities before cleanup. */
import {
  closeSync, constants, fstatSync, ftruncateSync, lstatSync, openSync, readFileSync, rmSync, writeFileSync, writeSync, type BigIntStats,
} from 'node:fs'
import { createHash } from 'node:crypto'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { setImmediate as nextTurn, setTimeout as delay } from 'node:timers/promises'
import { PaseoRuntimeError, type CliLocations } from './api.ts'

/** A path alone cannot distinguish a replacement, even when its contents match. */
export interface FileClaim {
  identity: string
  contents: string
}

// Match Paseo 0.22.4 owner-ipc. The owner directory may be shared with other private services.
export function ownerSocket(home: string, env: NodeJS.ProcessEnv) {
  const uid = process.getuid!()
  const xdg = env.XDG_RUNTIME_DIR?.trim()
  const directory = xdg && isAbsolute(xdg) ? join(xdg, 'paseo')
    : join(env.TMPDIR || env.TMP || env.TEMP || '/tmp', 'paseo-' + uid)
  const name = 'owner-' + createHash('sha256').update(resolve(home)).digest('hex').slice(0, 16) + '.sock'
  const path = join(directory, name)
  return Buffer.byteLength(path) <= 103 ? path : join('/tmp', 'paseo-' + uid, name)
}

/** The lock and temporary tree are created before the daemon starts. */
export interface Lease {
  root: string
  rootIdentity: string
  lock: string
  launchDigest?: string
  login?: CliLocations & { HOME: string; source?: string; accounts?: CliLocations[] }
  stage?: { directory: string; identity: string; ownerEndpoint: string; runtime?: string }
  service?: { pid: number; started: string; version: string; serverId: string; record: FileClaim }
  listeners?: { main: string; owner: string; parent: string }
}

function identity(stats: BigIntStats | undefined, kind: 'file' | 'directory' | 'socket' | 'listener') {
  const uid = process.getuid?.()
  if (!stats || uid === undefined || stats.uid !== BigInt(uid) || (kind !== 'listener' && (stats.mode & 0o077n)) ||
      (kind === 'file' && (!stats.isFile() || stats.nlink !== 1n)) ||
      (kind === 'directory' && !stats.isDirectory()) ||
      ((kind === 'socket' || kind === 'listener') && (!stats.isSocket() || stats.nlink !== 1n))) {
    throw new PaseoRuntimeError('oa:runtime.identity')
  }
  return `${stats.dev}:${stats.ino}:${stats.birthtimeNs}`
}

/** @param path Private path to verify without following links.
 * @param kind Required type.
 * @returns Filesystem identity across processes, preserving full inode precision.
 */
export function secure(path: string, kind: 'file' | 'directory' | 'socket') {
  return identity(lstatSync(path, { bigint: true, throwIfNoEntry: false }), kind)
}

// Darwin's open(2) acquires the file lock before it returns the descriptor.
const O_EXLOCK = 0x20
const startedAt = new Date(Date.now() - process.uptime() * 1000).toISOString()

export function openLock(path: string, disposition: 'recover' | 'replace-record') {
  if (process.platform !== 'darwin') throw new PaseoRuntimeError('oa:runtime.configuration')
  const flags = constants.O_RDWR | constants.O_CREAT | constants.O_NOFOLLOW | constants.O_NONBLOCK | O_EXLOCK
  // On Darwin O_TRUNC takes effect only after O_EXLOCK succeeds. A loser must never see the previous PID.
  const truncate = disposition === 'replace-record'
  if (truncate) {
    const current = lstatSync(path, { bigint: true, throwIfNoEntry: false })
    if (current) identity(current, 'file')
  }
  const fd = openSync(path, truncate ? flags | constants.O_TRUNC : flags, 0o600)
  try {
    identity(fstatSync(fd, { bigint: true }), 'file')
    return fd
  } catch (error) {
    closeSync(fd)
    throw error
  }
}

function occupied(root: string, path: string) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    identity(fstatSync(fd, { bigint: true }), 'file')
    const contents = readFileSync(fd, 'utf8')
    if (!contents) return
    const { pid, startedAt } = JSON.parse(contents)
    return new PaseoRuntimeError('oa:runtime.occupied', `${root} 已由进程 ${pid} 占用，启动时间 ${startedAt}`)
  } finally { closeSync(fd) }
}

/** A backend holds this descriptor independently of every daemon launch. */
export async function lockBackend(root: string, waitForLock = false) {
  const deadline = performance.now() + (waitForLock ? 10_000 : 0)
  const path = join(root, 'backend.lock')
  const contents = JSON.stringify({ pid: process.pid, startedAt })
  let fd: number
  for (;;) {
    try {
      fd = openLock(path, 'replace-record')
      break
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EAGAIN') throw error
      const remaining = deadline - performance.now()
      if (remaining > 0) {
        await delay(Math.min(50, remaining))
        continue
      }
      const conflict = occupied(root, path)
      if (conflict) throw conflict
      // A simultaneous winner may still be publishing. Never spin if the other process is suspended.
      await nextTurn()
      throw occupied(root, path) ?? new PaseoRuntimeError('oa:runtime.occupied', `${root} 已被占用，进程信息尚未写入`)
    }
  }
  try {
    writeFileSync(fd, contents)
  } catch (error) {
    closeSync(fd)
    throw error
  }
  let held = true
  return () => {
    if (!held) return
    held = false
    closeSync(fd)
  }
}

/** @param path Previously unoccupied path.
 * @param contents Exact record for this launch.
 * @returns Identity from the exclusive writer's descriptor.
 */
export function claimFile(path: string, contents: string): FileClaim {
  const fd = openSync(path, 'wx', 0o600)
  try {
    writeFileSync(fd, contents)
    return { identity: identity(fstatSync(fd, { bigint: true }), 'file'), contents }
  } finally {
    closeSync(fd)
  }
}

/** @param path File to compare.
 * @param claim Evidence from the writer of the file.
 */
export function verifyFile(path: string, claim: FileClaim) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const file = fstatSync(fd, { bigint: true })
    if (identity(file, 'file') !== claim.identity || file.size !== BigInt(Buffer.byteLength(claim.contents)) ||
        readFileSync(fd, 'utf8') !== claim.contents || secure(path, 'file') !== claim.identity) {
      throw new PaseoRuntimeError('oa:runtime.identity')
    }
  } finally {
    closeSync(fd)
  }
}

/** Verify both persistent identities before touching any launch artifacts. */
export function verifyLease(lease: Lease) {
  if (secure(lease.root, 'directory') !== lease.rootIdentity) throw new PaseoRuntimeError('oa:runtime.identity')
  if (secure(join(lease.root, 'paseo.lock'), 'file') !== lease.lock) throw new PaseoRuntimeError('oa:runtime.identity')
}

function stageOf(lease: Lease) {
  const { stage } = lease
  if (!stage || secure(stage.directory, 'directory') !== stage.identity) {
    throw new PaseoRuntimeError('oa:runtime.identity')
  }
  return stage
}

// The primary listener inherits the process umask inside an owner-only directory.
function mainIdentity(path: string) {
  return identity(lstatSync(path, { bigint: true, throwIfNoEntry: false }), 'listener')
}

/** @param lease Private launch directories.
 * @returns The two bound socket identities and the owner socket's immediate directory.
 */
export function boundListeners(lease: Lease) {
  const { directory, ownerEndpoint } = stageOf(lease)
  return {
    parent: secure(dirname(ownerEndpoint), 'directory'),
    main: mainIdentity(join(directory, 'daemon.sock')),
    owner: secure(ownerEndpoint, 'socket'),
  }
}

/** @param lease The launch whose listeners will be used or released.
 * @param closed After stop, absent sockets are expected. A surviving socket must still belong to this launch.
 */
export function verifyListeners(lease: Lease, closed: boolean) {
  const { directory, ownerEndpoint } = stageOf(lease)
  const expected = lease.listeners
  const main = join(directory, 'daemon.sock')
  const needed = (path: string) => !closed || !!lstatSync(path, { throwIfNoEntry: false })
  if ((needed(main) && mainIdentity(main) !== expected?.main) ||
      (expected && needed(dirname(ownerEndpoint)) && secure(dirname(ownerEndpoint), 'directory') !== expected?.parent) ||
      (needed(ownerEndpoint) && secure(ownerEndpoint, 'socket') !== expected?.owner)) {
    throw new PaseoRuntimeError('oa:runtime.identity')
  }
}

/** Cleanup cannot release either system lock or unlink a replacement. */
export function releaseLease(lease: Lease) {
  verifyLease(lease)
  if (!lease.stage || !lstatSync(lease.stage.directory, { throwIfNoEntry: false })) return
  verifyListeners(lease, true)
  rmSync(lease.stage.directory, { recursive: true })
}

/** Read a published lease without opening an untrusted link or a special file. */
export function readLease(root: string): Lease {
  const file = join(root, 'paseo.lock')
  secure(file, 'file')
  const lease: Lease = JSON.parse(readFileSync(file, 'utf8'))
  if (lease.root !== root) throw new PaseoRuntimeError('oa:runtime.identity')
  verifyLease(lease)
  stageOf(lease)
  return lease
}

export function publishLease(fd: number, lease: Lease) {
  if (identity(fstatSync(fd, { bigint: true }), 'file') !== lease.lock) throw new PaseoRuntimeError('oa:runtime.identity')
  const line = Buffer.from(JSON.stringify({ ...lease, pid: process.pid, startedAt }) + '\n')
  if (writeSync(fd, line, 0, line.length, 0) !== line.length) throw new PaseoRuntimeError('oa:runtime.configuration')
  ftruncateSync(fd, line.length)
}

function previousRecord(fd: number): { lock: string; stage: { directory: string; identity: string } } | undefined {
  const contents = readFileSync(fd, 'utf8')
  if (!contents) return
  try {
    const record = JSON.parse(contents)
    if (typeof record?.lock === 'string' && typeof record.stage?.directory === 'string' &&
        typeof record.stage.identity === 'string') return record
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
  }
  // JSON diagnostics can contain fragments of the private record.
  console.warn('无法解析上次的 Paseo 锁记录，保留原临时目录。')
}

function removePreviousStage(fd: number, lock: string) {
  const previous = previousRecord(fd)
  if (previous?.lock !== lock) return
  const { directory, identity } = previous.stage
  const name = basename(directory)
  if (!name.startsWith('oa-paseo-') || directory !== join('/tmp', name)) return
  if (!lstatSync(directory, { throwIfNoEntry: false }) || secure(directory, 'directory') !== identity) return
  // The kernel lock proves the worker is gone, even if it died before publishing the bound sockets.
  rmSync(directory, { recursive: true })
}

/** Only the lock holder can recover the private stage left by a killed worker. */
export function recoverLease(root: string, fd: number): Lease {
  const lock = identity(fstatSync(fd, { bigint: true }), 'file')
  const rootIdentity = secure(root, 'directory')
  const lease = { root, rootIdentity, lock }
  verifyLease(lease)
  try {
    removePreviousStage(fd, lock)
  } catch {
    console.warn('无法确认或清理上次的 Paseo 临时目录，跳过清理。')
  }
  return lease
}
