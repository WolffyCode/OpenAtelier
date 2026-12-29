/** A derived Codex adapter receives a credential in its environment. Shell snapshots must be off before launch. */
import { execFileSync, type ExecFileSyncOptions } from 'node:child_process'
import {
  closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, writeFileSync,
} from 'node:fs'
import { basename, delimiter, dirname, isAbsolute, join, sep } from 'node:path'
import { BackendError } from '@openatelier/contracts-backend'
import type { ProviderSelection } from './providers.ts'
import type { Configuration } from './index.ts'

const settings = '[features]\nshell_snapshot = false\n'
const signature = '=anchor apple generic and identifier "codex" and certificate leaf[subject.OU] = "2DC432GLL2"'

function requirePrivate(ok: boolean): asserts ok {
  if (!ok) throw new BackendError('oa:error.forbidden')
}

// Resolve existing links and the volume's spelling before appending any not-yet-created suffix.
function prospectiveDirectory(path: string) {
  requirePrivate(isAbsolute(path))
  // A trailing slash makes lstat follow the final link, including a dangling link to a future home.
  let parent = path.replace(/\/+$/u, '') || sep
  const tail: string[] = []
  while (!lstatSync(parent, { throwIfNoEntry: false })) {
    const name = basename(parent)
    requirePrivate(name !== '..' && parent !== dirname(parent))
    tail.unshift(name)
    parent = dirname(parent)
  }
  // An unresolved link is ambiguous, even when its immediate target is currently absent.
  return join(realpathSync.native(parent), ...tail)
}

function within(path: string, root: string) {
  return path === root || path.startsWith(root.endsWith(sep) ? root : root + sep)
}

/** @param dataRoot Existing canonical application root, checked before creating the provider home. */
export function checkProfileSeparation(dataRoot: string) {
  const root = realpathSync.native(dataRoot)
  requirePrivate(!root.split(sep).some(part => part.toLowerCase() === '.codex'))
  const { HOME, CODEX_HOME } = process.env
  requirePrivate(!!HOME)
  const caller = prospectiveDirectory(HOME)
  requirePrivate(!within(caller, root))
  const profiles = [join(caller, '.codex')]
  if (CODEX_HOME) profiles.push(CODEX_HOME)
  for (const path of profiles) {
    const profile = prospectiveDirectory(path)
    requirePrivate(!within(root, profile) && !within(profile, root))
  }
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
 * @returns A check bound to these directory identities for the lifetime of the private service.
 */
export function prepareSettings(dataRoot: string, home: string) {
  requirePrivate(home === join(dataRoot, 'home'))
  checkProfileSeparation(dataRoot)
  const data = directory(dataRoot)
  const parent = directory(home)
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
    checkProfileSeparation(dataRoot)
    for (const [path, original] of [[dataRoot, data], [home, parent], [root, stat]] as const) {
      const current = directory(path)
      requirePrivate(current.dev === original.dev && current.ino === original.ino)
    }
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

function checked<T>(operation: () => T): T {
  try {
    return operation()
  } catch (error) {
    if (error instanceof BackendError) throw error
    throw new BackendError('oa:error.invalid')
  }
}

function executable(path: string) {
  const candidates = path.split(delimiter).map(dir => join(dir, 'codex'))
    .filter(file => lstatSync(file, { throwIfNoEntry: false }))
  const binary = candidates[0]
  if (!binary || candidates.length !== 1 || process.platform !== 'darwin') throw new BackendError('oa:error.unsupported')
  const stat = lstatSync(binary, { bigint: true })
  requirePrivate(stat.isFile() && stat.nlink === 1n && (stat.mode & 0o022n) === 0n &&
    (Number(stat.uid) === process.getuid?.() || stat.uid === 0n) && realpathSync(binary) === binary)
  return { binary, stat }
}

/** @param config Validated deployment.
 * @returns A per-instance check of the original profile and signed executable, plus a cold-start probe.
 */
export function verifyCodex(config: Configuration) {
  if (!requiresSnapshotGuard(config.providers)) return
  const { HOME, PATH } = config.environment
  return checked(() => {
    const { binary, stat } = executable(PATH)
    const options = {
      env: { HOME, PATH }, cwd: config.workspacePath, timeout: 10_000, killSignal: 'SIGKILL',
      stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 256 * 1024,
    } satisfies ExecFileSyncOptions
    execFileSync('/usr/bin/codesign', ['--verify', '--strict', '-R', signature, binary], options)
    const verify = prepareSettings(config.dataRoot, HOME)
    function check() {
      checked(() => {
        const current = executable(PATH)
        requirePrivate(current.binary === binary && current.stat.dev === stat.dev && current.stat.ino === stat.ino &&
          current.stat.ctimeNs === stat.ctimeNs)
        verify()
      })
    }
    function probe() {
      check()
      const output = checked(() => execFileSync(binary, ['features', 'list'], options).toString())
      if (!snapshotsDisabled(output)) throw new BackendError('oa:error.unsupported')
      check()
    }
    probe()
    return { check, probe }
  })
}
