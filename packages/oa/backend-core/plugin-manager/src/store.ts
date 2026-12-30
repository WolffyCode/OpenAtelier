/** The installed registry keeps the approved bytes, independent of the user's staging directory. */
import { createHash } from 'node:crypto'
import {
  constants, closeSync, fstatSync, lstatSync, openSync, readFileSync, realpathSync,
  readdirSync, type Stats,
} from 'node:fs'
import { join } from 'node:path'
import { privateFile } from '@openatelier/backend-core-records'
import { BackendError } from '@openatelier/contracts-backend'
import { parseUserManifest, type PluginManifest } from '@openatelier/contracts-plugin'

type Files = { descriptor: string; backend: string | null; frontend: string | null }
export type Bundle = { manifest: PluginManifest; digest: string; files: Files; publishedAt?: string }
export type Receipt = { digest: string; files: Files; enabled: boolean; priority: number; grants: string[]; failure?: string }
export type Registry = { format: 'oa:plugins.1'; revision: number; entries: Receipt[]; preferences: Record<string,string> }

const manifestLimit = 32 * 1024
const moduleLimit = 256 * 1024
const registryLimit = 48 * 1024 * 1024
export const maxPlugins = 32
const encoder = new TextEncoder()
const bytes = (text: string) => encoder.encode(text).length

function requireOwner(stat: Stats) {
  if (stat.uid !== process.getuid?.() || (stat.mode & 0o022)) throw new BackendError('oa:error.forbidden')
}

function directory(path: string) {
  const stat = lstatSync(path)
  requireOwner(stat)
  if (!stat.isDirectory() || realpathSync(path) !== path) throw new BackendError('oa:error.forbidden')
  return stat
}

function read(path: string, limit: number) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = fstatSync(fd)
    requireOwner(stat)
    if (!stat.isFile() || stat.size > limit || stat.nlink !== 1 || realpathSync(path) !== path) {
      throw new BackendError('oa:error.forbidden')
    }
    const raw = readFileSync(fd)
    if (raw.length > limit) throw new BackendError('oa:error.overflow')
    return { text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(raw), modified: stat.mtimeMs }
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
  const registry = privateFile(root, 'oa-plugins-v1.json', registryLimit)
  const staging = join(root, 'plugins')

  function load(): Registry {
    const body = registry.read()
    if (body === undefined) {
      return { format: 'oa:plugins.1', revision: 0, entries: [], preferences: {} }
    }
    const value: Registry = JSON.parse(body)
    if (value.format !== 'oa:plugins.1' || !Number.isSafeInteger(value.revision) || value.revision < 0 ||
        !Array.isArray(value.entries) || value.entries.length > maxPlugins || !value.preferences ||
        Object.getPrototypeOf(value.preferences) !== Object.prototype ||
        Object.entries(value.preferences).some(([key,id]) => !key.startsWith('oa:') || typeof id !== 'string' || !id.startsWith('oa:'))) {
      throw new BackendError('oa:error.invalid')
    }
    return value
  }

  function save(value: Registry) {
    registry.write(JSON.stringify(value))
  }

  function candidate(id: string): Bundle {
    registry.verify()
    const slug = /^oa:user\.([a-z][a-z0-9-]{0,62})$/.exec(id)?.[1]
    if (!slug) throw new BackendError('oa:error.forbidden')
    directory(staging)
    const path = join(staging, slug)
    const dir = directory(path)
    // Use the same file descriptors as the approved bytes. Ignore unrelated files in the directory.
    const { text: descriptor, modified } = read(join(path, 'manifest.json'), manifestLimit)
    const manifest = parseUserManifest(JSON.parse(descriptor))
    if (manifest.id !== id) throw new BackendError('oa:error.forbidden')
    const frontend = manifest.frontend ? read(join(path, manifest.frontend), moduleLimit) : undefined
    const backend = manifest.backend ? read(join(path, manifest.backend), moduleLimit) : undefined
    const files = { descriptor, frontend: frontend?.text ?? null, backend: backend?.text ?? null }
    const latest = Math.max(modified, frontend?.modified ?? modified, backend?.modified ?? modified)
    const after = directory(path)
    if (after.dev !== dir.dev || after.ino !== dir.ino) throw new BackendError('oa:error.forbidden')
    return { files, manifest, digest: digestOf(files), publishedAt: new Date(latest).toISOString() }
  }

  function candidates(skip: ReadonlySet<string>) {
    const result: Bundle[] = []
    registry.verify()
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
