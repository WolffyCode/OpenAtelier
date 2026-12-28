/** A derived Codex adapter receives a credential in its environment. Shell snapshots must be off before launch. */
import { execFileSync, type ExecFileSyncOptions } from 'node:child_process'
import {
  closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, writeFileSync,
} from 'node:fs'
import { delimiter, join } from 'node:path'
import { BackendError, type ProviderSelection } from '@openatelier/contracts-backend'
import type { Configuration } from './index.ts'

const settings = '[features]\nshell_snapshot = false\n'
const signature = '=anchor apple generic and identifier "codex" and certificate leaf[subject.OU] = "2DC432GLL2"'

function requirePrivate(ok: boolean): asserts ok {
  if (!ok) throw new BackendError('oa:error.forbidden')
}

function directory(path: string) {
  const stat = lstatSync(path)
  requirePrivate(stat.isDirectory() && stat.uid === process.getuid?.() &&
    (stat.mode & 0o7777) === 0o700 && realpathSync(path) === path)
  return stat
}

function verifyFile(path: string, expected: string) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = fstatSync(fd)
    requirePrivate(stat.isFile() && stat.uid === process.getuid?.() && stat.nlink === 1 && (stat.mode & 0o7777) === 0o600)
    if (stat.size !== Buffer.byteLength(expected) || !readFileSync(fd).equals(Buffer.from(expected))) {
      throw new BackendError('oa:error.conflict')
    }
  } finally {
    closeSync(fd)
  }
}

/** @param dataRoot Canonical owner-only application directory.
 * @param home Canonical provider home of this application.
 * @returns A check for changes during the CLI probe. Existing unowned directories are never adopted.
 */
export function prepareSettings(dataRoot: string, home: string) {
  requirePrivate(home === join(dataRoot, 'home'))
  directory(dataRoot)
  directory(home)
  const root = join(home, '.codex')
  const owner = join(root, 'oa-owner')
  const file = join(root, 'config.toml')
  const fresh = !lstatSync(root, { throwIfNoEntry: false })
  if (fresh) mkdirSync(root, { mode: 0o700 })
  const stat = directory(root)
  const identity = 'oa:codex ' + stat.dev + ':' + stat.ino + '\n'
  if (fresh) {
    writeFileSync(file, settings, { mode: 0o600, flag: 'wx' })
    writeFileSync(owner, identity, { mode: 0o600, flag: 'wx' })
  }
  function verify() {
    directory(dataRoot)
    directory(home)
    const current = directory(root)
    requirePrivate(current.dev === stat.dev && current.ino === stat.ino)
    verifyFile(owner, identity)
    verifyFile(file, settings)
  }
  verify()
  return verify
}

/** @param output Native feature table in the application home.
 * @returns Whether both known snapshot mechanisms are present exactly once and disabled.
 */
export function snapshotsDisabled(output: string) {
  const rows = output.split(/\r?\n/u).map(line => line.trim()).filter(line => line.startsWith('shell_snapshot'))
  return rows.length === 2 && rows.some(row => /^shell_snapshot\s+stable\s+false$/u.test(row)) &&
    rows.some(row => /^shell_snapshot_v2\s+under development\s+false$/u.test(row))
}

/**
 * @param providers Trusted local selections.
 * @returns Whether a Codex adapter will receive credentials from the private source.
 */
export function requiresSnapshotGuard(providers: ProviderSelection[]) {
  return providers.some(entry => entry.family === 'codex' && entry.id !== entry.family)
}

/** @param config Validated deployment. Probe only the native command that will receive derived Codex credentials.
 */
export function verifyCodex(config: Configuration) {
  if (!requiresSnapshotGuard(config.providers)) return
  const { HOME, PATH } = config.environment
  try {
    const candidates = PATH.split(delimiter).map(path => join(path, 'codex'))
      .filter(file => lstatSync(file, { throwIfNoEntry: false }))
    const binary = candidates[0]
    if (!binary || candidates.length !== 1 || process.platform !== 'darwin') throw new BackendError('oa:error.unsupported')
    const stat = lstatSync(binary)
    requirePrivate(stat.isFile() && stat.nlink === 1 && (stat.mode & 0o022) === 0 &&
      (stat.uid === process.getuid?.() || stat.uid === 0) && realpathSync(binary) === binary)
    const options = {
      env: { HOME, PATH }, cwd: config.workspacePath, timeout: 10_000, killSignal: 'SIGKILL',
      stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 256 * 1024,
    } satisfies ExecFileSyncOptions
    execFileSync('/usr/bin/codesign', ['--verify', '--strict', '-R', signature, binary], options)
    const verify = prepareSettings(config.dataRoot, HOME)
    const output = execFileSync(binary, ['features', 'list'], options).toString()
    if (!snapshotsDisabled(output)) throw new BackendError('oa:error.unsupported')
    verify()
  } catch (error) {
    if (error instanceof BackendError) throw error
    throw new BackendError('oa:error.invalid')
  }
}
