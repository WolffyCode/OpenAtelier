// Adapted from Paseo c0accf57, packages/server/src/terminal/terminal-worker-runtime.ts (Apache-2.0, see NOTICE).
import { createHash } from 'node:crypto'
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { registeredVersions } from './host/records.ts'
import { terminalProtocol } from './protocol.ts'

const bundle = join(import.meta.dirname, '../lib/terminal-app')
const digest = /^[a-f0-9]{64}$/
const runtimeName = /^\d+-[a-f0-9]{64}$/

/** Hash the exact bundle and platform files, not the install path or application version. */
export function runtimeHash(directory: string, destination?: string) {
  const hash = createHash('sha256')
  for (const name of readdirSync(directory, { recursive: true, encoding: 'utf8' }).sort()) {
    const path = join(directory, name)
    const stat = lstatSync(path)
    if (stat.isDirectory()) continue
    if (!stat.isFile()) throw new Error('终端程序包中有非普通文件')
    const bytes = readFileSync(path)
    hash.update(`${name}\0${bytes.length}\0`)
    hash.update(bytes)
    if (destination) {
      const target = join(destination, name)
      mkdirSync(dirname(target), { recursive: true, mode: 0o700 })
      writeFileSync(target, bytes, { flag: 'wx', mode: name.endsWith('/spawn-helper') ? 0o700 : 0o600 })
    }
  }
  return hash.digest('hex')
}

function privateDirectory(path: string) {
  mkdirSync(path, { recursive: true, mode: 0o700 })
  const stat = lstatSync(path)
  if (!stat.isDirectory() || stat.uid !== process.getuid?.() || (stat.mode & 0o077)) {
    throw new Error(`终端程序目录须为本人独用：${path}`)
  }
  return path
}

function ready(directory: string, hash: string) {
  const stat = lstatSync(directory, { throwIfNoEntry: false })
  if (!stat?.isDirectory() || (stat.mode & 0o077) || stat.uid !== process.getuid?.()) return false
  try {
    const helper = join(directory, 'node_modules/node-pty/prebuilds', `${process.platform}-${process.arch}`, 'spawn-helper')
    return runtimeHash(directory) === hash && (lstatSync(helper).mode & 0o700) === 0o700
  } catch {
    // A missing or unreadable part makes the copy unusable.
    return false
  }
}

function temporary(parent: string) { return mkdtempSync(join(parent, `.tmp-${process.pid}-`)) }

function discardInterrupted(parent: string) {
  for (const name of readdirSync(parent)) {
    const match = /^\.tmp-([1-9]\d*)-[a-zA-Z0-9]+$/.exec(name)
    if (!match) continue
    try { process.kill(Number(match[1]), 0) } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ESRCH') rmSync(join(parent, name), { recursive: true, force: true })
    }
  }
}

/** Development uses the built files in place. A packaged worker must survive removal of its installation. */
export function terminalRuntime(root: string, packaged: boolean) {
  const hash = readFileSync(bundle + '.sha256', 'utf8').trim()
  if (!digest.test(hash)) throw new Error('终端程序包的内容标识无效')
  const version = `${terminalProtocol}-${hash}`
  if (!packaged) return { version, program: join(bundle, 'worker.mjs') }
  const parent = privateDirectory(join(privateDirectory(join(root, 'run')), 'terminal-app'))
  const directory = join(parent, version)
  discardInterrupted(parent)
  if (!ready(directory, hash)) {
    const stage = temporary(parent)
    const next = join(stage, 'next')
    const broken = join(stage, 'broken')
    try {
      if (runtimeHash(bundle, next) !== hash) throw new Error('终端程序包不完整')
      // Keep the old files in place until a complete replacement is available.
      if (lstatSync(directory, { throwIfNoEntry: false }) && !ready(directory, hash)) {
        renameSync(directory, broken)
      }
      try { renameSync(next, directory) } catch (error) {
        // A concurrent launch can publish the same identity first.
        if (!ready(directory, hash)) {
          if (lstatSync(broken, { throwIfNoEntry: false })) renameSync(broken, directory)
          throw error
        }
      }
    } finally { rmSync(stage, { recursive: true, force: true }) }
  }
  return { version, program: join(directory, 'worker.mjs') }
}

/** A worker of an earlier build still needs its own spawn-helper when it opens another shell. */
export async function pruneRuntimes(root: string, current: string) {
  const parent = join(root, 'run/terminal-app')
  const candidates = readdirSync(parent, { withFileTypes: true }).filter(entry =>
    entry.isDirectory() && runtimeName.test(entry.name) && entry.name !== current)
  if (!candidates.length) return
  const keep = registeredVersions(root)
  if (!keep || [...keep].some(version => !runtimeName.test(version))) return
  for (const { name } of candidates) {
    if (keep.has(name)) continue
    const removed = temporary(parent)
    try {
      // Never expose a half-deleted copy under its published identity.
      renameSync(join(parent, name), removed)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    } finally { rmSync(removed, { recursive: true, force: true }) }
  }
}
