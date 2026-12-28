/** Private launch files for one invocation of the official daemon. */
import { createHash, randomUUID } from 'node:crypto'
import {
  copyFileSync, cpSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync,
  renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync,
} from 'node:fs'
import { delimiter, dirname, isAbsolute, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { splitProviders } from './providers.ts'
import { PaseoRuntimeError, type PaseoRuntimeOptions } from './api.ts'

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

function stageServer(directory: string) {
  installed(import.meta.resolve('@getpaseo/client/node'), '@getpaseo/client', 2)
  installed(import.meta.resolve('@getpaseo/protocol/provider-config'), '@getpaseo/protocol', 1)
  const source = installed(import.meta.resolve('@getpaseo/server/daemon-control'), '@getpaseo/server', 3)
  const entry = join(directory, 'entry')
  const server = join(entry, 'node_modules/@getpaseo/server')
  const plugins = join(source, 'dist/server/builtin-plugins')
  // The official loader scans built-ins even with user plugins disabled. Keep the empty directory.
  cpSync(source, server, {
    recursive: true,
    filter: path => path !== join(source, 'node_modules') && dirname(path) !== plugins,
  })
  symlinkSync(resolve(source, '../..'), join(directory, 'node_modules'), 'dir')
  const extension = import.meta.url.endsWith('.ts') ? 'ts' : 'js'
  const worker = join(entry, 'worker.m' + extension)
  copyFileSync(new URL('./worker.' + extension, import.meta.url), worker)
  return worker
}

function secure(path: string, kind: 'file' | 'directory' | 'socket') {
  const stats = lstatSync(path)
  const rightType = (kind === 'file' && stats.isFile() && stats.nlink === 1) ||
    (kind === 'directory' && stats.isDirectory()) || (kind === 'socket' && stats.isSocket())
  if (!rightType || stats.uid !== process.getuid?.() || (stats.mode & 0o077)) {
    throw new PaseoRuntimeError('oa:runtime.identity')
  }
}

function privateRoot(path: string) {
  if (!isAbsolute(path) || path.split(sep).includes('.paseo')) throw new PaseoRuntimeError('oa:runtime.configuration')
  mkdirSync(path, { recursive: true, mode: 0o700 })
  secure(path, 'directory')
  const root = realpathSync(path)
  if (root.split(sep).includes('.paseo')) throw new PaseoRuntimeError('oa:runtime.identity')
  return root
}

function config(providers: PaseoRuntimeOptions['providers'], listen: string) {
  const off = { enabled: false }
  return {
    daemon: { listen, relay: off, usage: off, tools: off },
    features: { webUi: off, dictation: off, voiceMode: off },
    pluginsEnabled: false,
    agents: { providers: {
      claude: off, codex: off, copilot: off, opencode: off, pi: off, omp: off,
      mock: off, 'mock-slow': off, ...providers,
    } },
  }
}

function environment(source: NodeJS.ProcessEnv, directory: string) {
  if (!source.HOME || !isAbsolute(source.HOME) || !source.PATH?.split(delimiter).every(isAbsolute)) {
    throw new PaseoRuntimeError('oa:runtime.configuration')
  }
  return { HOME: source.HOME, PATH: source.PATH, XDG_RUNTIME_DIR: directory, TMPDIR: directory }
}

/** @param options Trusted deployment settings.
 * @returns An exclusive private home and ephemeral addresses. Release only after confirmed exit.
 */
export function prepare(options: PaseoRuntimeOptions) {
  const root = privateRoot(options.dataRoot)
  const home = join(root, 'paseo')
  const lease = join(root, 'paseo.lock')
  const nonce = randomUUID()
  try {
    writeFileSync(lease, nonce, { flag: 'wx', mode: 0o600 })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new PaseoRuntimeError('oa:runtime.occupied')
    throw error
  }
  let stage: string | undefined
  function releaseFiles() {
    secure(lease, 'file')
    if (readFileSync(lease, 'utf8') !== nonce) throw new PaseoRuntimeError('oa:runtime.identity')
    if (stage) rmSync(stage, { recursive: true, force: true })
    unlinkSync(lease)
  }
  try {
    const marker = join(home, 'oa-instance')
    if (!lstatSync(home, { throwIfNoEntry: false })) {
      mkdirSync(home, { mode: 0o700 })
      writeFileSync(marker, 'oa:paseo', { flag: 'wx', mode: 0o600 })
    }
    secure(home, 'directory')
    if (lstatSync(join(home, 'paseo.pid'), { throwIfNoEntry: false })) throw new PaseoRuntimeError('oa:runtime.occupied')
    if (!lstatSync(marker, { throwIfNoEntry: false })) throw new PaseoRuntimeError('oa:runtime.identity')
    secure(marker, 'file')
    if (readFileSync(marker, 'utf8') !== 'oa:paseo') throw new PaseoRuntimeError('oa:runtime.identity')
    // A short private directory prevents Darwin from truncating the address or falling back to a shared IPC directory.
    const directory = mkdtempSync('/tmp/oa-paseo-')
    stage = directory
    const listen = join(directory, 'daemon.sock')
    const digest = createHash('sha256').update(home).digest('hex').slice(0, 16)
    const endpoint = join(directory, 'paseo', `owner-${digest}.sock`)
    const env = environment(options.environment, directory)
    const { settings, overrides } = splitProviders(options.providers)
    const persisted = config(overrides, listen)
    const worker = stageServer(directory)
    const target = join(home, 'config.json')
    if (lstatSync(target, { throwIfNoEntry: false })) secure(target, 'file')
    const temporary = join(home, nonce)
    writeFileSync(temporary, JSON.stringify(persisted), { mode: 0o600, flag: 'wx' })
    renameSync(temporary, target)
    return {
      home, listen, worker, env, settings, persisted, releaseFiles,
      ownerChannel(address: string | undefined) {
        if (address !== endpoint) throw new PaseoRuntimeError('oa:runtime.identity')
        secure(directory, 'directory')
        secure(dirname(endpoint), 'directory')
        secure(endpoint, 'socket')
        return endpoint
      },
    }
  } catch (error) {
    releaseFiles()
    throw error
  }
}
