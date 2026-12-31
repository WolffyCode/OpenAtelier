/** ShipIt can finish the replacement only while the previous desktop is absent. */
import { execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { recordEvent } from './update-journal.ts'
import { gt, valid } from 'semver'

interface Installation {
  readonly home: string
  readonly profile: string
  readonly bundle: string
  readonly version: string
  readonly uid: number
}

interface Request {
  readonly bundle: string
  readonly from: string
  readonly target: string
  readonly requested: number
  readonly attempt?: string
}

export type InstallationState =
  | { action: 'start'; interrupted?: string; launch?: { attempt?: string } }
  | { action: 'leave'; attempt?: string }

const handoffFile = 'install-handoff.json'
// A stalled installer must not permanently lock the owner out of the previous version.
const maxAge = 15 * 60_000
const nativeWriteWindow = 60_000
const maxFileBytes = 64 * 1024
const commandOptions = {
  env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' }, encoding: 'utf8', timeout: 1000,
  maxBuffer: maxFileBytes, stdio: 'pipe',
} as const

function ownFile(file: string, uid: number) {
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile() || stat.uid !== uid || stat.nlink !== 1 || stat.size > maxFileBytes || (stat.mode & 0o077)) {
      throw new Error('Unexpected update metadata')
    }
    return { bytes: readFileSync(fd), modified: stat.mtimeMs }
  } finally { closeSync(fd) }
}

function isRequest(value: unknown): value is Request {
  if (!value || typeof value !== 'object') return false
  const { bundle, from, target, requested, attempt } = value as Partial<Request>
  return typeof bundle === 'string' && typeof from === 'string' && typeof target === 'string' &&
    (attempt === undefined || (typeof attempt === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(attempt))) &&
    valid(from) === from && valid(target) === target && gt(target, from) && Number.isSafeInteger(requested)
}

/** Record only a version that Electron has accepted for a native quit and install. */
export function recordHandoff(app: Installation, version: string | undefined, attempt: string = randomUUID()) {
  const value = { bundle: realpathSync(app.bundle), from: app.version, target: version, requested: Date.now(), attempt }
  if (!isRequest(value)) throw new Error('Invalid installation version')
  const file = join(app.profile, handoffFile)
  const candidate = file + '.' + randomUUID()
  writeFileSync(candidate, JSON.stringify(value), { mode: 0o600, flag: 'wx' })
  try { renameSync(candidate, file) } catch (error) {
    unlinkSync(candidate)
    throw error
  }
  return { attempt, expires: value.requested + maxAge }
}

function plistString(bundle: string, key: string) {
  return execFileSync('/usr/bin/plutil', ['-extract', key, 'raw', '-o', '-', join(bundle, 'Contents/Info.plist')], commandOptions).trim()
}

/** Read executable names only, never arguments or environment variables. */
export function runningInstaller(app: Installation) {
  const ids = execFileSync('/usr/bin/pgrep', ['-u', String(app.uid), '-x', 'ShipIt'], commandOptions).trim().split(/\s+/)
  if (!ids.every(id => /^[1-9]\d*$/.test(id))) return false
  const rows = execFileSync('/bin/ps', ['-ww', '-p', ids.join(','), '-o', 'uid=,stat=,comm='], commandOptions)
  const expected = join(app.bundle, 'Contents/Frameworks/Squirrel.framework/Resources/ShipIt')
  const actual = realpathSync(expected)
  return rows.split('\n').some(line => {
    const match = /^\s*(\d+)\s+(\S+)\s+(.+)$/.exec(line)
    if (!match || Number(match[1]) !== app.uid || /^[ZTX]/.test(match[2]!)) return false
    const executable = match[3]!
    if (!executable.startsWith('/') || !executable.endsWith('/ShipIt')) return false
    // ps can retain both the launch path and Framework aliases. Compare the two physical paths.
    try { return realpathSync(executable) === actual } catch {
      // A candidate can disappear before its path is resolved. Check the other matching processes.
      return false
    }
  })
}

function localBundle(url: string) {
  const parsed = new URL(url)
  if (parsed.protocol !== 'file:' || parsed.host || parsed.search || parsed.hash) throw new Error('Unexpected bundle URL')
  return resolve(fileURLToPath(parsed))
}

function nativeRequestMatches(app: Installation, request: Request) {
  const identifier = plistString(app.bundle, 'CFBundleIdentifier')
  if (!/^[a-zA-Z0-9][a-zA-Z0-9.-]+$/.test(identifier)) return false
  const location = join(app.home, 'Library/Caches', identifier + '.ShipIt')
  const { bytes, modified } = ownFile(join(location, 'ShipItState.plist'), app.uid)
  if (Math.abs(modified - request.requested) > nativeWriteWindow) return false
  const state = JSON.parse(execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', '-'], { ...commandOptions, input: bytes }))
  if (state.bundleIdentifier !== identifier || state.launchAfterInstallation !== true || realpathSync(localBundle(state.targetBundleURL)) !== request.bundle) return false
  const staged = localBundle(state.updateBundleURL)
  const folder = dirname(staged)
  if (!/^update\.[a-zA-Z0-9]+$/.test(basename(folder)) || !basename(staged).endsWith('.app')) return false
  if (realpathSync(dirname(folder)) !== realpathSync(location)) return false
  for (const dir of [location, folder, staged]) {
    const stat = lstatSync(dir)
    if (!stat.isDirectory() || stat.uid !== app.uid || (stat.mode & 0o022)) return false
  }
  return plistString(staged, 'CFBundleIdentifier') === identifier && plistString(staged, 'CFBundleShortVersionString') === request.target
}

/** Never hold an application open to watch its own installer. Uncertain evidence allows startup. */
export function installationState(app: Installation, active = runningInstaller): InstallationState {
  const file = join(app.profile, handoffFile)
  let request: unknown
  try {
    request = JSON.parse(ownFile(file, app.uid).bytes.toString('utf8'))
    if (!isRequest(request) || request.bundle !== realpathSync(app.bundle)) return { action: 'start' }
  } catch {
    // No record, an unsafe file or an inaccessible bundle does not establish a handoff.
    return { action: 'start' }
  }
  const age = Date.now() - request.requested
  const fresh = age >= 0 && age <= maxAge
  if (request.from !== app.version) {
    try { unlinkSync(file) } catch {
      console.warn('无法清理上次更新记录。')
    }
    if (fresh && request.target === app.version) return { action: 'start', launch: { attempt: request.attempt } }
    return { action: 'start' }
  }
  if (fresh) {
    try {
      if (nativeRequestMatches(app, request) && active(app)) return { action: 'leave', attempt: request.attempt }
    } catch {
      // No matching live installer. Keep the old application usable and offer a verified retry.
    }
  }
  if (request.attempt) recordEvent(app, request.attempt, 'interrupted')
  return { action: 'start', interrupted: request.target }
}

/** The feedback must not keep a process with the target app identifier alive. */
export function showInstallProgress() {
  const message = 'display dialog "更新正在安装，完成后会自动打开。请稍候。" with title "OpenAtelier" buttons {"好"} default button 1 giving up after 4'
  const unavailable = () => console.warn('更新提示未能显示。')
  try {
    const child = spawn('/usr/bin/osascript', ['-e', message], {
      cwd: '/', env: { PATH: '/usr/bin:/bin' }, detached: true, stdio: 'ignore',
    })
    child.on('error', unavailable)
    child.unref()
  } catch { unavailable() }
}
