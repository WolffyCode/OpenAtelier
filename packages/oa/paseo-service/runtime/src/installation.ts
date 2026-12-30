/** Private launch files for one invocation of the official daemon. */
import {
  closeSync, copyFileSync, cpSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, realpathSync,
  renameSync, symlinkSync, unlinkSync, writeFileSync,
} from 'node:fs'
import { createHmac, randomBytes } from 'node:crypto'
import { dirname, isAbsolute, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { daemonLaunchEnvironment } from '@getpaseo/server/daemon-control'
import type { Distribution } from './distribution.ts'
import { openLock, ownerSocket, publishLease, recoverLease, releaseLease, secure } from './lease.ts'
import { validateProviders } from './providers.ts'
import { PaseoRuntimeError, type LaunchSettings } from './api.ts'

/** The runtime and handshake must use this exact published version. */
export const release = '0.22.4'

function installed(url: string, name: string, levels: number) {
  const entry = fileURLToPath(url)
  const root = resolve(dirname(entry), ...Array<string>(levels).fill('..'))
  const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  if (manifest.name !== name || manifest.version !== release || !lstatSync(entry).isFile()) {
    throw new PaseoRuntimeError('oa:runtime.version')
  }
  return root
}

function stageServer(directory: string, files?: Distribution) {
  if (files) return files.entry
  // Development uses the local package tree, which has no installed release or build cache.
  installed(import.meta.resolve('@getpaseo/client/node'), '@getpaseo/client', 2)
  installed(import.meta.resolve('@getpaseo/protocol/provider-config'), '@getpaseo/protocol', 1)
  const source = installed(import.meta.resolve('@getpaseo/server/daemon-control'), '@getpaseo/server', 3)
  const entry = join(directory, 'entry')
  const server = join(entry, 'node_modules/@getpaseo/server')
  const plugins = join(source, 'dist/server/builtin-plugins')
  // On every start the daemon would replace the user's own copies of these skills in all CLI folders of the login.
  const omitted = [join(source, 'node_modules'), join(source, 'dist/server/skills')]
  // The official loader scans built-ins even with user plugins disabled. Keep the empty directory.
  cpSync(source, server, {
    recursive: true,
    filter: path => !omitted.includes(path) && dirname(path) !== plugins,
  })
  symlinkSync(resolve(source, '../..'), join(directory, 'node_modules'), 'dir')
  const extension = import.meta.url.endsWith('.ts') ? 'ts' : 'js'
  const worker = join(entry, 'worker.m' + extension)
  for (const module of ['api', 'lease']) {
    const file = module + '.' + extension
    copyFileSync(new URL('./' + file, import.meta.url), join(entry, file))
  }
  copyFileSync(new URL('./worker.' + extension, import.meta.url), worker)
  return worker
}

function privateRoot(path: string) {
  if (!isAbsolute(path) || path.split(sep).includes('.paseo')) throw new PaseoRuntimeError('oa:runtime.configuration')
  mkdirSync(path, { recursive: true, mode: 0o700 })
  secure(path, 'directory')
  const root = realpathSync(path)
  if (root.split(sep).includes('.paseo')) throw new PaseoRuntimeError('oa:runtime.identity')
  return root
}

function config(settings: LaunchSettings, listen: string) {
  const off = { enabled: false }
  const providers = validateProviders(settings.agents.providers)
  return {
    // Never toggle hooks at runtime: switching them off would remove the user's existing CLI hooks.
    daemon: {
      listen, relay: off, enableTerminalAgentHooks: false,
      tools: { enabled: true, groups: { orchestration: true, schedules: true, changeRequests: true, browser: true } },
      appendSystemPrompt: settings.appendSystemPrompt,
    },
    features: { webUi: off, dictation: { enabled: settings.dictation ?? false }, voiceMode: { enabled: settings.voiceMode ?? false } },
    // Leave skill removal and selection unregistered. They write to the user's skill directories.
    pluginsEnabled: false,
    agents: { providers: {
      claude: off, codex: off, copilot: off, opencode: off, pi: off, omp: off,
      mock: off, 'mock-slow': off, ...providers,
    } },
  }
}

function environment(source: LaunchSettings['environment']) {
  if (!source.HOME || !isAbsolute(source.HOME) || !source.PATH) {
    throw new PaseoRuntimeError('oa:runtime.configuration', '登录环境缺少有效的 HOME 或 PATH。')
  }
  return { ...source }
}

/** Freeze the validated input before asking the host to stop anything. */
export function plan(settings: LaunchSettings, build?: string) {
  const env = environment(settings.environment)
  const persisted = config(settings, '')
  const { providers } = persisted.agents
  const value = { build, providers, order: Object.keys(providers) }
  // Object insertion order can change between reads. Provider order and command arguments are significant.
  const encoded = JSON.stringify(value, (_key, field) => {
    if (!field || typeof field !== 'object' || Array.isArray(field)) return field
    return Object.fromEntries(Object.keys(field).sort().map(name => [name, field[name]]))
  })
  const digest = (key: Buffer) => createHmac('sha256', key).update(encoded).digest('hex')
  return {
    env, persisted, digest, distribution: settings.distribution, providerSource: settings.providerSource, accounts: settings.accounts,
  }
}

export type Launch = ReturnType<typeof plan>
const keyFile = 'launch.key'

/** The random key never leaves the owner-only stage. Missing evidence cannot prove a match. */
export function matchesLaunch(directory: string, expected: string | undefined, launch: Launch) {
  if (!expected) return false
  const file = join(directory, keyFile)
  if (!lstatSync(file, { throwIfNoEntry: false })) return false
  secure(file, 'file')
  const key = readFileSync(file)
  return key.length === 32 && launch.digest(key) === expected
}

/**
 * Replace the private files while no daemon runs. The lock is free again on return, because a program the host starts
 * cannot inherit it. The daemon takes it itself. In between, only the backend that holds `backend.lock` gets here.
 * @param dataRoot Private application data.
 * @param settings Trusted deployment settings.
 * @returns What to start, or nothing while a previous daemon still holds the lock.
 */
export function prepare(dataRoot: string, settings: Launch) {
  const root = privateRoot(dataRoot)
  const home = join(root, 'paseo')
  let fd: number
  try {
    fd = openLock(join(root, 'paseo.lock'), 'recover')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EAGAIN') return
    throw error
  }
  try { return stage(settings, root, home, fd) } finally { closeSync(fd) }
}

function stage(settings: Launch, root: string, home: string, fd: number) {
  const lease = recoverLease(root, fd)
  try {
    const marker = join(home, 'oa-instance')
    if (!lstatSync(home, { throwIfNoEntry: false })) {
      mkdirSync(home, { mode: 0o700 })
      writeFileSync(marker, 'oa:paseo', { flag: 'wx', mode: 0o600 })
    }
    secure(home, 'directory')
    const pidFile = join(home, 'paseo.pid')
    const stale = lstatSync(pidFile, { throwIfNoEntry: false })
    if (!lstatSync(marker, { throwIfNoEntry: false })) {
      throw new PaseoRuntimeError(stale ? 'oa:runtime.occupied' : 'oa:runtime.identity')
    }
    secure(marker, 'file')
    if (readFileSync(marker, 'utf8') !== 'oa:paseo') throw new PaseoRuntimeError('oa:runtime.identity')
    if (stale) {
      secure(pidFile, 'file')
      unlinkSync(pidFile)
    }
    // Only the primary socket lives in the staged application. Paseo picks its owner address from the login environment.
    const { env } = settings
    const directory = mkdtempSync('/tmp/oa-paseo-')
    const listen = join(directory, 'daemon.sock')
    const owner = ownerSocket(home, env)
    const files = settings.distribution
    lease.stage = { directory, identity: secure(directory, 'directory'), ownerEndpoint: owner,
      ...(files && { runtime: dirname(files.node) }) }
    // Keep only the path inputs needed for file access checks after a backend replacement.
    lease.login = {
      HOME: env.HOME!,
      ...(env.CLAUDE_CONFIG_DIR && { CLAUDE_CONFIG_DIR: env.CLAUDE_CONFIG_DIR }),
      ...(env.CODEX_HOME && { CODEX_HOME: env.CODEX_HOME }),
      ...(settings.providerSource && { source: settings.providerSource }),
      ...(settings.accounts && { accounts: settings.accounts }),
    }
    const key = randomBytes(32)
    writeFileSync(join(directory, keyFile), key, { flag: 'wx', mode: 0o600 })
    lease.launchDigest = settings.digest(key)
    publishLease(fd, lease)
    const persisted = { ...settings.persisted, daemon: { ...settings.persisted.daemon, listen } }
    const worker = stageServer(directory, files)
    const target = join(home, 'config.json')
    if (lstatSync(target, { throwIfNoEntry: false })) secure(target, 'file')
    const temporary = join(home, '.oa-config.pending')
    if (lstatSync(temporary, { throwIfNoEntry: false })) {
      secure(temporary, 'file')
      unlinkSync(temporary)
    }
    const output = openSync(temporary, 'wx', 0o600)
    try {
      try { writeFileSync(output, JSON.stringify(persisted)) } finally { closeSync(output) }
      renameSync(temporary, target)
    } catch (error) {
      unlinkSync(temporary)
      throw error
    }
    const launched = daemonLaunchEnvironment({ env, home, mode: 'managed' }) as Record<string, string>
    return { ...(files && { node: files.node }), program: worker, args: [], env: launched, input: release }
  } catch (error) {
    releaseLease(lease)
    throw error
  }
}
