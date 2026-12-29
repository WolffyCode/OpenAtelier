/** The installed registry keeps the approved bytes, independent of the user's staging directory. */
import { createHash, randomUUID } from 'node:crypto'
import {
  constants, closeSync, fstatSync, fsyncSync, lstatSync, openSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync,
  readdirSync, type Stats,
} from 'node:fs'
import { join } from 'node:path'
import { BackendError } from '@openatelier/contracts-backend'
import { parseUserManifest, type PluginManifest } from '@openatelier/contracts-plugin'

type Files = { descriptor: string; backend: string | null; frontend: string | null }
export type Bundle = { manifest: PluginManifest; digest: string; files: Files }
export type Receipt = { digest: string; files: Files; enabled: boolean; priority: number; grants: string[]; failure?: string }
export type Registry = { format: 'oa:plugins.1'; revision: number; disabled: string[]; entries: Receipt[]; preferences: Record<string,string> }

const manifestLimit = 32 * 1024
const moduleLimit = 256 * 1024
const registryLimit = 48 * 1024 * 1024
export const maxPlugins = 32
const encoder = new TextEncoder()
const bytes = (text: string) => encoder.encode(text).length

function requirePrivate(stat: Stats, mask: number) {
  if (stat.uid !== process.getuid?.() || (stat.mode & mask)) throw new BackendError('oa:error.forbidden')
}

function directory(path: string, mask = 0o022) {
  const stat = lstatSync(path)
  requirePrivate(stat, mask)
  if (!stat.isDirectory() || realpathSync(path) !== path) throw new BackendError('oa:error.forbidden')
  return stat
}

function read(path: string, limit: number, mask = 0o022) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = fstatSync(fd)
    requirePrivate(stat, mask)
    if (!stat.isFile() || stat.size > limit || stat.nlink !== 1 || realpathSync(path) !== path) {
      throw new BackendError('oa:error.forbidden')
    }
    const raw = readFileSync(fd)
    if (raw.length > limit) throw new BackendError('oa:error.overflow')
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(raw)
  } finally {
    closeSync(fd)
  }
}

function digestOf(files: Files) {
  return createHash('sha256').update(JSON.stringify([files.descriptor, files.backend, files.frontend])).digest('hex')
}

/** Read exactly the named, in-memory package files. No path supplied by a browser is opened. */
export function inspectBundle(input: unknown): Bundle {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new BackendError('oa:error.invalid')
  const named: Record<string, unknown> = input as Record<string, unknown>
  function file(name: string, limit: number) {
    const value = named[name]
    if (!Object.hasOwn(named, name) || typeof value !== 'string' || !value.trim() ||
        bytes(value) > limit || !value.isWellFormed()) throw new BackendError('oa:error.invalid')
    return value
  }
  const descriptor = file('manifest.json', manifestLimit)
  let manifest: PluginManifest
  try { manifest = parseUserManifest(JSON.parse(descriptor)) } catch { throw new BackendError('oa:error.invalid') }
  const files = {
    descriptor,
    frontend: manifest.frontend ? file(manifest.frontend, moduleLimit) : null,
    backend: manifest.backend ? file(manifest.backend, moduleLimit) : null,
  }
  if (Object.keys(input).length !== 1 + Number(!!manifest.frontend) + Number(!!manifest.backend)) {
    throw new BackendError('oa:error.invalid')
  }
  return { manifest, digest: digestOf(files), files }
}

export function installed(receipt: Receipt): Bundle {
  const { files, digest, grants, priority, enabled } = receipt
  if (typeof files.descriptor !== 'string' || bytes(files.descriptor) > manifestLimit || digestOf(files) !== digest) {
    throw new BackendError('oa:error.invalid')
  }
  const manifest = parseUserManifest(JSON.parse(files.descriptor))
  for (const side of ['frontend','backend'] as const) {
    const code = files[side]
    if (manifest[side] ? typeof code !== 'string' || bytes(code) > moduleLimit : code !== null) {
      throw new BackendError('oa:error.invalid')
    }
  }
  if (typeof enabled !== 'boolean' || !Number.isSafeInteger(priority) || Math.abs(priority) > 10_000 ||
      (receipt.failure !== undefined && (typeof receipt.failure !== 'string' || enabled)) ||
      !Array.isArray(grants) || grants.length !== manifest.permissions.length || !manifest.permissions.every(id => grants.includes(id))) {
    throw new BackendError('oa:error.forbidden')
  }
  return { manifest, digest, files }
}

export function openRegistry(root: string) {
  const known = directory(root, 0o077)
  const registry = join(root, 'oa-plugins-v1.json')
  const staging = join(root, 'plugins')
  function verify() {
    const current = directory(root, 0o077)
    if (current.dev !== known.dev || current.ino !== known.ino) throw new BackendError('oa:error.forbidden')
  }

  function load(): Registry {
    verify()
    if (!lstatSync(registry, { throwIfNoEntry: false })) {
      return { format: 'oa:plugins.1', revision: 0, disabled: [], entries: [], preferences: {} }
    }
    const value: Registry = JSON.parse(read(registry, registryLimit, 0o077))
    if (value.format !== 'oa:plugins.1' || !Number.isSafeInteger(value.revision) || value.revision < 0 ||
        !Array.isArray(value.disabled) || value.disabled.some(id => typeof id !== 'string' || !id.startsWith('oa:')) ||
        !Array.isArray(value.entries) || value.entries.length > maxPlugins || !value.preferences ||
        Object.getPrototypeOf(value.preferences) !== Object.prototype ||
        Object.entries(value.preferences).some(([key,id]) => !key.startsWith('oa:') || typeof id !== 'string' || !id.startsWith('oa:'))) {
      throw new BackendError('oa:error.invalid')
    }
    return value
  }

  function save(value: Registry) {
    verify()
    const body = JSON.stringify(value)
    if (bytes(body) > registryLimit) throw new BackendError('oa:error.overflow')
    const existing = lstatSync(registry, { throwIfNoEntry: false })
    if (existing) {
      requirePrivate(existing, 0o077)
      if (!existing.isFile() || existing.nlink !== 1) throw new BackendError('oa:error.forbidden')
    }
    const tmp = registry + '.' + randomUUID()
    const fd = openSync(tmp, 'wx', 0o600)
    try {
      try {
        writeFileSync(fd, body)
        fsyncSync(fd)
      } finally { closeSync(fd) }
      verify()
      renameSync(tmp, registry)
    } catch (error) {
      verify()
      unlinkSync(tmp)
      throw error
    }
  }

  function candidate(id: string): Bundle {
    verify()
    const slug = /^oa:user\.([a-z][a-z0-9-]{0,62})$/.exec(id)?.[1]
    if (!slug) throw new BackendError('oa:error.forbidden')
    directory(staging)
    const path = join(staging, slug)
    const dir = directory(path)
    const descriptor = read(join(path, 'manifest.json'), manifestLimit)
    const manifest = parseUserManifest(JSON.parse(descriptor))
    if (manifest.id !== id) throw new BackendError('oa:error.forbidden')
    const files = {
      descriptor,
      frontend: manifest.frontend ? read(join(path, manifest.frontend), moduleLimit) : null,
      backend: manifest.backend ? read(join(path, manifest.backend), moduleLimit) : null,
    }
    const after = directory(path)
    if (after.dev !== dir.dev || after.ino !== dir.ino) throw new BackendError('oa:error.forbidden')
    return { files, manifest, digest: digestOf(files) }
  }

  function candidates(skip: ReadonlySet<string>) {
    const result: Bundle[] = []
    verify()
    if (!lstatSync(staging, { throwIfNoEntry: false })) return result
    directory(staging)
    for (const slug of readdirSync(staging).sort()) {
      const id = 'oa:user.' + slug
      if (skip.has(id)) continue
      try {
        result.push(candidate(id))
      } catch {
        // An unreadable or invalid source cannot advertise an installable identity.
      }
      if (result.length >= maxPlugins) break
    }
    return result
  }

  return { load, save, candidate, candidates }
}
