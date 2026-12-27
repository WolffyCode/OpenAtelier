/** Inspect and manage the current user's macOS oa link, independently of Electron. */
import { execFile, spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { link as hardLink, lstat, mkdir, open, readlink, rename, symlink, unlink } from 'node:fs/promises'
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
  | { kind: 'absent'; rcFile?: string; line?: string }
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
const ownBundleId = 'com.wolffycode.openatelier'
// The same variables the desktop's environment probe sets, so oh-my-zsh and tmux plugins do not wait for an answer.
const probeEnvironment = { DISABLE_AUTO_UPDATE: 'true', ZSH_TMUX_AUTOSTARTED: 'true', ZSH_TMUX_AUTOSTART: 'false' }
const framedAnswer = /\0OA_PATH\0([^\0]*)\0([^\0]*)\0OA_END\0/u

/** Settle at the closing marker: programs started by a profile can hold stdout open long after the answer. */
function askShell(shell: string, home: string, query: string): Promise<RegExpExecArray | undefined> {
  return new Promise((settle, reject) => {
    const child = spawn(shell, ['-ilc', query], {
      cwd: home, stdio: ['ignore', 'pipe', 'ignore'], detached: true,
      env: {
        ...probeEnvironment, HOME: home, SHELL: shell, ZDOTDIR: home, XDG_CONFIG_HOME: join(home, '.config'),
        PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
      },
    })
    let output = ''
    let finished = false
    const finish = (answer?: RegExpExecArray) => {
      if (finished) return
      finished = true
      clearTimeout(timer)
      child.stdout.off('data', read)
      child.stdout.resume()
      child.unref()
      settle(answer)
    }
    const killGroup = () => {
      if (child.pid === undefined) return
      try {
        process.kill(-child.pid, 'SIGKILL')
      } catch (error) {
        if (error instanceof Error && 'code' in error && error.code === 'ESRCH') return
        reject(/* plain-error: Local probe failure only. */ new Error('Failed to stop login shell', { cause: error }))
      }
    }
    const timer = setTimeout(() => {
      killGroup()
      finish()
    }, shellTimeoutMs)
    const read = (chunk: string) => {
      output += chunk
      const answer = framedAnswer.exec(output)
      if (answer) finish(answer)
      // Profiles may print any amount before the answer; only the end can still hold it.
      else if (output.length > 2 * shellOutputLimit) output = output.slice(-shellOutputLimit)
    }
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', read)
    child.stdout.on('error', () => {
      if (!finished) killGroup()
      finish()
    })
    child.on('error', () => { finish() })
    child.on('close', () => { finish() })
  })
}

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
  const framed = await askShell(shell, home, query)
  if (!framed) return
  const paths = (framed[1] ?? '').split(':')
  const onPath = paths.some(item => item === '~/.local/bin' || (isAbsolute(item) && resolve(item) === join(home, localBin)))
  const command = (framed[2] ?? '').trim()
  return { onPath, command: isAbsolute(command) ? resolve(command) : command }
}

async function metadata(path: string) {
  try {
    return await lstat(path, { bigint: true })
  } catch (error) {
    if (error instanceof Error && 'code' in error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) return
    throw error
  }
}

/** Another program may ship its own bin/oa in its bundle; only the bundle id tells whose it is. */
async function isOpenAtelier(bundle: string): Promise<boolean> {
  const plist = join(bundle, 'Contents/Info.plist')
  try {
    if (!(await metadata(plist))?.isFile()) return false
    const { stdout } = await promisify(execFile)('/usr/bin/plutil', ['-extract', 'CFBundleIdentifier', 'raw', '-o', '-', plist])
    const id = stdout.trim()
    return id === ownBundleId || id.startsWith(ownBundleId + '.')
  } catch (error) {
    // An unreadable identity never gives permission to replace an existing application's command.
    if (error instanceof Error) return false
    throw error
  }
}

interface Seen { dev: bigint; ino: bigint; text: string }

/** Move the entry away first, then look at what was moved: nothing can be swapped in between the look and the change. */
async function takeAside(link: string, expected: Seen): Promise<string | undefined> {
  const aside = join(dirname(link), '.oa-' + randomUUID())
  try {
    await rename(link, aside)
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined
    throw error
  }
  const moved = await lstat(aside, { bigint: true })
  if (moved.isSymbolicLink() && moved.dev === expected.dev && moved.ino === expected.ino
    && await readlink(aside) === expected.text) return aside
  await putBack(aside, link)
  return undefined
}

/** Never overwrites: when the name is taken again, the entry stays aside and the error names it. */
async function putBack(aside: string, link: string) {
  const info = await lstat(aside)
  if (info.isSymbolicLink()) await symlink(await readlink(aside), link)
  else if (info.isFile()) await hardLink(aside, link)
  else {
    if (await metadata(link)) {
      const collision = /* plain-error: Match the file system's EEXIST. */ new Error(`The entry is kept at ${aside}`)
      throw Object.assign(collision, { code: 'EEXIST' })
    }
    await rename(aside, link)
    return
  }
  await unlink(aside)
}

async function inspectEntry({ home, appPath }: OaCommandOptions): Promise<{ entry: Entry; seen: string; link?: Seen }> {
  assert(isAbsolute(home) && isAbsolute(appPath), 'Absolute home and application paths required')
  const app = resolve(appPath)
  if (app.startsWith('/Volumes/') || app.includes('/AppTranslocation/')) return { entry: { kind: 'temporary' }, seen: 'temporary' }
  const link = join(home, localBin, 'oa')
  const info = await metadata(link)
  if (!info) return { entry: { kind: 'absent' }, seen: 'absent' }
  let entry: Entry = { kind: 'taken' }
  let text = ''
  if (info.isSymbolicLink()) {
    text = await readlink(link)
    const target = resolve(dirname(link), text)
    if (target === join(app, launcher)) {
      entry = { kind: 'installed' }
    } else if (target.endsWith('.app/' + launcher)) {
      const bundle = resolve(target, '../../../..')
      const other = await metadata(target)
      const ours = await isOpenAtelier(bundle)
      if (other?.isFile() && ours) entry = { kind: 'other-copy', target }
      else if (!other && (ours || (!await metadata(bundle) && basename(bundle).startsWith('OpenAtelier')))) {
        entry = { kind: 'moved', target }
      } else entry = { kind: 'taken', target }
    } else {
      entry = { kind: 'taken', target }
    }
  }
  const identity = [info.dev, info.ino, info.mode, info.mtimeNs, info.ctimeNs, JSON.stringify(entry)]
  const seen = createHash('sha256').update(identity.join(':')).digest('hex')
  return { entry, seen, ...(info.isSymbolicLink() && { link: { dev: info.dev, ino: info.ino, text } }) }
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
    const original = await file.readFile()
    if (original.length !== current.size || original.includes(localBin)) return false
    if (append) {
      const addition = Buffer.from(`\n# Added by OpenAtelier\n${append}\n`)
      try {
        await file.appendFile(addition)
      } catch (error) {
        // Half a line can hold an unmatched quote, and then every new terminal reports an error.
        const { size } = await file.stat()
        const extra = size - current.size
        if (extra > 0 && extra <= addition.length) {
          const written = Buffer.alloc(extra)
          const { bytesRead } = await file.read(written, 0, extra, current.size)
          if (bytesRead === extra && addition.subarray(0, extra).equals(written) && (await file.stat()).size === size) {
            await file.truncate(current.size)
          }
        }
        throw error
      }
    }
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
    if (result && !result.onPath && !rc.rcFile) return { state: { kind: 'absent', line: rc.line }, seen }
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
  const target = resolve(options.appPath, launcher)
  if (action === 'remove') {
    if (current.link && (kind === 'installed' || kind === 'moved')) {
      const aside = await takeAside(link, current.link)
      if (aside) await unlink(aside)
    }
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
  } else if (action === 'repair' && current.link && (kind === 'moved' || kind === 'other-copy')) {
    const aside = await takeAside(link, current.link)
    if (!aside) return inspectOaCommand(options)
    try {
      await symlink(target, link)
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'EEXIST') {
        // Someone else took the name: leave it to them.
        await unlink(aside)
        return inspectOaCommand(options)
      }
      await putBack(aside, link)
      throw error
    }
    await unlink(aside)
  } else {
    return inspectOaCommand(options)
  }
  return describeCommand(options, await inspectEntry(options), true)
}
