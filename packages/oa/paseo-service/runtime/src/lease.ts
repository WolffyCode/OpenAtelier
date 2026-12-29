/** Files owned by a single application launch. Only the private IPC channel shares their identities. */
import {
  closeSync, constants, fstatSync, ftruncateSync, lstatSync, openSync, readFileSync, rmSync, unlinkSync, writeFileSync, type BigIntStats,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { PaseoRuntimeError } from './api.ts'

/** A path alone cannot distinguish a replacement, even when its contents match. */
export interface FileClaim {
  identity: string
  contents: string
}

/** The lock and temporary tree are created before the daemon starts. */
export interface Lease {
  root: string
  rootIdentity: string
  lock: FileClaim
  stage?: { directory: string; identity: string; ownerEndpoint: string }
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

export function openLock(path: string) {
  if (process.platform !== 'darwin') throw new PaseoRuntimeError('oa:runtime.configuration')
  const flags = constants.O_RDWR | constants.O_CREAT | constants.O_NOFOLLOW | constants.O_NONBLOCK | O_EXLOCK
  const fd = openSync(path, flags, 0o600)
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
    const { pid, startedAt } = JSON.parse(readFileSync(fd, 'utf8'))
    return new PaseoRuntimeError('oa:runtime.occupied', `${root} 已由进程 ${pid} 占用，启动时间 ${startedAt}`)
  } finally { closeSync(fd) }
}

/** A backend holds this descriptor independently of every daemon launch. */
export function lockBackend(root: string) {
  const path = join(root, 'backend.lock')
  let fd: number
  try {
    fd = openLock(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EAGAIN') throw occupied(root, path)
    throw error
  }
  try {
    const contents = JSON.stringify({ pid: process.pid, startedAt })
    writeFileSync(fd, contents)
    ftruncateSync(fd, Buffer.byteLength(contents))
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

/** @param lease Original ownership evidence, never reconstructed from stale files. */
export function verifyLease(lease: Lease) {
  if (secure(lease.root, 'directory') !== lease.rootIdentity) throw new PaseoRuntimeError('oa:runtime.identity')
  verifyFile(join(lease.root, 'paseo.lock'), lease.lock)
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
      (needed(dirname(ownerEndpoint)) && secure(dirname(ownerEndpoint), 'directory') !== expected?.parent) ||
      (needed(ownerEndpoint) && secure(ownerEndpoint, 'socket') !== expected?.owner)) {
    throw new PaseoRuntimeError('oa:runtime.identity')
  }
}

/** @param lease Release the lock last so the next launch cannot overlap teardown. */
export function releaseLease(lease: Lease) {
  const { root, stage } = lease
  verifyLease(lease)
  if (stage) {
    verifyListeners(lease, true)
    rmSync(stage.directory, { recursive: true })
    verifyLease(lease)
  }
  unlinkSync(join(root, 'paseo.lock'))
}
