/** Inspect and manage the current user's macOS oa link, independently of Electron. */
import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, mkdir, open, readlink, rename, symlink, unlink } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import assert from 'node:assert/strict'

/** All locations come from the desktop main process. appPath is the .app directory. */
export interface OaCommandOptions {
  readonly home: string
  readonly shell: string | null
  readonly appPath: string
}

type Reach =
  | { kind: 'found' }
  | { kind: 'not-on-path'; line: string; rcFile?: string }
  | { kind: 'shadowed'; by: string }
  | { kind: 'unknown' }

export type OaCommandState =
  | { kind: 'absent'; rcFile?: string }
  | { kind: 'installed'; reach: Reach }
  | { kind: 'moved' | 'other-copy'; target: string }
  | { kind: 'taken'; target?: string }
  | { kind: 'temporary' }

interface Inspection {
  state: OaCommandState
  seen: string
}

type Action = 'install' | 'repair' | 'remove'
type Entry = Exclude<OaCommandState, { kind: 'installed' }> | { kind: 'installed' }
interface Login { onPath: boolean; command: string }

const shellTimeoutMs = 5000
const shellOutputLimit = 65536
const launcher = 'Contents/Resources/bin/oa'
const exportLine = 'export PATH="$HOME/.local/bin:$PATH"'
const localBin = '.local/bin'
const shellQuery = promisify(execFile)

// Adapted from Paseo's desktop cli-install/shell-rc.ts for the macOS login files.
function shellRc({ shell, home }: OaCommandOptions) {
  switch (basename(shell ?? '')) {
    case 'zsh': return { rcFile: join(home, '.zshrc'), line: exportLine }
    case 'bash': return { rcFile: join(home, '.bash_profile'), line: exportLine }
    case 'fish': return { rcFile: join(home, '.config/fish/config.fish'), line: 'fish_add_path $HOME/.local/bin' }
    default: return { line: exportLine }
  }
}

async function login({ home, shell }: OaCommandOptions): Promise<Login | undefined> {
  if (!shell || !isAbsolute(shell)) return
  const path = basename(shell) === 'fish' ? '(string join : $PATH)' : '"$PATH"'
  const query = `printf '\\0OA_PATH\\0%s\\0' ${path}; command -v oa; printf '\\0OA_END\\0'`
  let stdout: string
  try {
    const result = await shellQuery(shell, ['-ilc', query], {
      cwd: home, timeout: shellTimeoutMs, maxBuffer: shellOutputLimit, killSignal: 'SIGKILL',
      env: { HOME: home, SHELL: shell, ZDOTDIR: home, XDG_CONFIG_HOME: join(home, '.config'), PATH: '/usr/bin:/bin:/usr/sbin:/sbin' },
    })
    stdout = result.stdout
  } catch (error) {
    // Login scripts may print credentials. A failed or timed-out probe yields no diagnostics to the window.
    if (error instanceof Error) return
    throw error
  }
  const framed = /\0OA_PATH\0([^\0]*)\0([^\0]*)\0OA_END\0/u.exec(stdout)
  if (!framed) return
  const paths = (framed[1] ?? '').split(':')
  const onPath = paths.some(item => item === '~/.local/bin' || (isAbsolute(item) && resolve(item) === join(home, localBin)))
  return { onPath, command: (framed[2] ?? '').trim() }
}

async function metadata(path: string) {
  try {
    return await lstat(path, { bigint: true })
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return
    throw error
  }
}

async function inspectEntry({ home, appPath }: OaCommandOptions): Promise<{ entry: Entry; seen: string }> {
  assert(isAbsolute(home) && isAbsolute(appPath), 'Absolute home and application paths required')
  const app = resolve(appPath)
  if (app.startsWith('/Volumes/') || app.includes('/AppTranslocation/')) return { entry: { kind: 'temporary' }, seen: 'temporary' }
  const link = join(home, localBin, 'oa')
  const info = await metadata(link)
  if (!info) return { entry: { kind: 'absent' }, seen: 'absent' }
  let entry: Entry = { kind: 'taken' }
  if (info.isSymbolicLink()) {
    const target = resolve(dirname(link), await readlink(link))
    if (target === join(app, launcher)) {
      entry = { kind: 'installed' }
    } else if (target.endsWith('.app/' + launcher)) {
      const other = await metadata(target)
      if (!other) entry = { kind: 'moved', target }
      else if (other.isFile()) entry = { kind: 'other-copy', target }
      else entry = { kind: 'taken', target }
    } else {
      entry = { kind: 'taken', target }
    }
  }
  const identity = [info.dev, info.ino, info.mode, info.mtimeNs, info.ctimeNs, JSON.stringify(entry)]
  const seen = createHash('sha256').update(identity.join(':')).digest('hex')
  return { entry, seen }
}

/** Refuse non-files and links. Read and append on the same descriptor so a replaced path cannot redirect a write. */
async function checkRc(rcFile: string, append?: string): Promise<boolean> {
  const info = await metadata(rcFile)
  if (!info && !append) return true
  if (info && (!info.isFile() || info.nlink !== 1n)) return false
  if (append) await mkdir(dirname(rcFile), { recursive: true })
  const flags = append ? constants.O_RDWR | constants.O_APPEND | constants.O_CREAT : constants.O_RDONLY
  const file = await open(rcFile, flags | constants.O_NOFOLLOW | constants.O_NONBLOCK, 0o600)
  try {
    const current = await file.stat()
    if (!current.isFile() || current.nlink !== 1) return false
    if ((await file.readFile('utf8')).includes(localBin)) return false
    if (append) await file.appendFile(`\n# Added by OpenAtelier\n${append}\n`)
    return true
  } finally {
    await file.close()
  }
}

type Link = Awaited<ReturnType<typeof inspectEntry>>

async function describeCommand(options: OaCommandOptions, { entry, seen }: Link, installed: boolean): Promise<Inspection> {
  if (entry.kind !== 'absent' && entry.kind !== 'installed') return { state: entry, seen }
  const result = await login(options)
  const rc = shellRc(options)
  if (entry.kind === 'absent') {
    if (result && !result.onPath && rc.rcFile) {
      try {
        if (await checkRc(rc.rcFile)) return { state: { kind: 'absent', rcFile: rc.rcFile }, seen }
      } catch (error) {
        // An unreadable profile never prevents installation of the link.
        if (!(error instanceof Error)) throw error
      }
    }
    return { state: entry, seen }
  }
  if (installed && result && !result.onPath && rc.rcFile) {
    if ((await inspectEntry(options)).seen !== seen) return inspectOaCommand(options)
    let added = false
    try {
      added = await checkRc(rc.rcFile, rc.line)
    } catch (error) {
      // The link remains installed. Report the manual command when editing the profile failed.
      if (!(error instanceof Error)) throw error
    }
    if (added) return inspectOaCommand(options)
  }
  let reach: Reach
  if (!result) reach = { kind: 'unknown' }
  else if (!result.command) reach = { kind: 'not-on-path', ...rc }
  else if (result.command === join(options.home, localBin, 'oa')) reach = { kind: 'found' }
  else reach = { kind: 'shadowed', by: result.command }
  return { state: { kind: 'installed', reach }, seen }
}

/** @param options - the current home, login shell and application bundle.
 * @returns link ownership, shell discovery and the fingerprint required to act.
 */
export async function inspectOaCommand(options: OaCommandOptions): Promise<Inspection> {
  return describeCommand(options, await inspectEntry(options), false)
}

/** @param options - trusted locations from the desktop.
 * @param action - requested link change.
 * @param seen - fingerprint from the user's last inspection.
 * @returns a fresh inspection even on a stale decision or a collision. Link permission errors reject unchanged.
 */
export async function runOaCommand(options: OaCommandOptions, action: Action, seen: string): Promise<Inspection> {
  const current = await inspectEntry(options)
  const { kind } = current.entry
  if (current.seen !== seen) return describeCommand(options, current, false)
  const link = join(options.home, localBin, 'oa')
  const target = join(options.appPath, launcher)
  if (action === 'remove') {
    if (kind === 'installed' || kind === 'moved') await unlink(link)
    return inspectOaCommand(options)
  }
  if (action === 'install' && kind === 'absent') {
    await mkdir(dirname(link), { recursive: true })
    try {
      await symlink(target, link)
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'EEXIST') return inspectOaCommand(options)
      throw error
    }
  } else if (action === 'repair' && (kind === 'moved' || kind === 'other-copy')) {
    const temp = join(dirname(link), '.oa-' + randomUUID())
    await symlink(target, temp)
    let replaced = false
    try {
      if ((await inspectEntry(options)).seen === seen) {
        await rename(temp, link)
        replaced = true
      }
    } finally {
      if (!replaced) await unlink(temp)
    }
    if (!replaced) return inspectOaCommand(options)
  } else {
    return inspectOaCommand(options)
  }
  return describeCommand(options, await inspectEntry(options), true)
}
