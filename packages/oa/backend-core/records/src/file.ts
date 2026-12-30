/** Atomic replacement of bounded UTF-8 files in an owner-only directory. */
import { randomUUID } from 'node:crypto'
import {
  closeSync, constants, fstatSync, fsyncSync, lstatSync, openSync, readFileSync, realpathSync,
  renameSync, unlinkSync, writeFileSync, type Stats,
} from 'node:fs'
import { basename, join } from 'node:path'
import { BackendError } from '@openatelier/contracts-backend'

function forbidden(): never {
  throw new BackendError('oa:error.forbidden')
}

function same(a: Stats, b: Stats) {
  return a.dev === b.dev && a.ino === b.ino
}

function checked(stat: Stats, limit: number) {
  if (!stat.isFile() || stat.uid !== process.getuid?.() || stat.nlink !== 1 || (stat.mode & 0o777) !== 0o600) forbidden()
  if (stat.size > limit) throw new BackendError('oa:error.overflow')
  return stat
}

/**
 * @param root - Canonical private directory. Replacing it invalidates this handle.
 * @param name - A single filename chosen by the service.
 * @param limit - Maximum encoded bytes, on both read and write.
 * @returns A synchronous file handle. Only absence yields undefined. Replacement never follows the old entry.
 */
export function privateFile(root: string, name: string, limit: number) {
  if (!name || basename(name) !== name || name === '.' || name === '..') forbidden()
  const path = join(root, name)
  const identity = lstatSync(root)
  function verify() {
    const dir = lstatSync(root, { throwIfNoEntry: false })
    if (!dir?.isDirectory() || !same(dir, identity) || realpathSync(root) !== root ||
      dir.uid !== process.getuid?.() || (dir.mode & 0o077)) forbidden()
  }
  verify()

  function existing() {
    verify()
    const stat = lstatSync(path, { throwIfNoEntry: false })
    return stat && checked(stat, limit)
  }

  function read() {
    const before = existing()
    if (!before) return
    const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    try {
      if (!same(before, checked(fstatSync(fd), limit))) forbidden()
      const bytes = readFileSync(fd)
      if (bytes.length > limit) throw new BackendError('oa:error.overflow')
      const after = existing()
      if (!after || !same(before, after)) forbidden()
      return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
    } finally { closeSync(fd) }
  }

  function publish(body: string, before: Stats | undefined) {
    if (Buffer.byteLength(body) > limit) throw new BackendError('oa:error.overflow')
    const tmp = path + '.' + randomUUID()
    const fd = openSync(tmp, 'wx', 0o600)
    try {
      try {
        writeFileSync(fd, body)
        fsyncSync(fd)
      } finally { closeSync(fd) }
      verify()
      const after = lstatSync(path, { throwIfNoEntry: false })
      if (before && after ? !same(before, after) : before !== after) forbidden()
      renameSync(tmp, path)
    } catch (error) {
      verify()
      unlinkSync(tmp)
      throw error
    }
  }

  function write(body: string) {
    publish(body, existing())
  }

  function replace(body: string) {
    verify()
    publish(body, lstatSync(path, { throwIfNoEntry: false }))
  }

  return { verify, read, write, replace }
}
