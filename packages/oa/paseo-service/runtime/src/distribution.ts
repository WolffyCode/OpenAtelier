/** An installed backend and the daemon it hands over must each keep the code of their own build. */
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { closeSync, copyFileSync, createReadStream, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, renameSync } from 'node:fs'
import { readdir, rm } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve, sep } from 'node:path'
import { release } from './installation.ts'
import { PaseoRuntimeError } from './api.ts'
import { openLock, readLease, secure } from './lease.ts'

const bundle = resolve(import.meta.dirname, '../../../../..')
const worker = 'packages/oa/paseo-service/runtime/lib/worker.js'
const plugin = 'packages/oa/backend-service/plugin-runtime/lib/worker.js'
const modules = 'packages/oa/paseo-service/runtime/node_modules/@getpaseo'
const entries = { client: 'dist/node/index.js', protocol: 'dist/provider-config.js', server: 'dist/server/server/daemon-instance.js' }
const versionName = /^[0-9a-f]{64}$/
const partialName = /^\.placing-([1-9]\d*)-[a-zA-Z0-9]{6}$/

// Darwin clonefile can clone a directory in one operation. Node's per-file flag can silently copy instead.
const clone = `
require 'fiddle'
call = Fiddle::Function.new(Fiddle::Handle::DEFAULT['clonefile'],
  [Fiddle::TYPE_VOIDP, Fiddle::TYPE_VOIDP, Fiddle::TYPE_INT], Fiddle::TYPE_INT)
exit(0) if call.call(ARGV[0], ARGV[1], 0) == 0
exit(Fiddle.last_error)
`

function run(exe: string, args: string[], signal: AbortSignal) {
  signal.throwIfAborted()
  return new Promise<number>((done, fail) => {
    const child = spawn(exe, args, { env: { LC_ALL: 'C' }, stdio: ['ignore', 'ignore', 'pipe'] })
    let full = false
    child.stderr.on('data', (chunk) => { if (String(chunk).includes('No space left on device')) full = true })
    const cancel = () => { child.kill('SIGKILL') }
    signal.addEventListener('abort', cancel, { once: true })
    child.once('error', fail)
    child.once('close', (code) => {
      signal.removeEventListener('abort', cancel)
      if (signal.aborted) fail(signal.reason)
      else done(full ? 28 : code ?? -1)
    })
  })
}

function problem(code?: string) {
  const message = code === 'ENOSPC' || code === 'EDQUOT' ? '磁盘空间不足，无法准备对话服务。请腾出空间后重试。'
    : code === 'EACCES' || code === 'EPERM' ? '没有权限写入对话服务目录。'
      : '无法准备对话服务，安装文件不完整或复制失败。'
  return new PaseoRuntimeError('oa:runtime.installation', message)
}

export async function copyDistribution(from: string, to: string, signal: AbortSignal, execute = run) {
  let code: number
  try { code = await execute('/usr/bin/ruby', ['--disable-gems', '-e', clone, from, to], signal) } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    code = 78
  }
  if (code === 0) return 'clone'
  // EXDEV, ENOTSUP, ENOSYS, EOPNOTSUPP, or an unavailable system runtime.
  if ([18, 45, 78, 102, 1].includes(code)) {
    await rm(to, { force: true, recursive: true })
    code = await execute('/bin/cp', ['-R', from, to], signal)
    if (code === 0) return 'copy'
  }
  throw problem(code === 28 ? 'ENOSPC' : code === 69 ? 'EDQUOT' : undefined)
}

function directory(folder: string) {
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  secure(folder, 'directory')
  if (realpathSync(folder) !== folder) throw problem()
  return folder
}

function regular(root: string, file: string) {
  const path = join(root, file)
  const st = lstatSync(path)
  if (!st.isFile() || !st.size || !realpathSync(path).startsWith(root + sep)) throw problem()
  return path
}

function identity(root: string) {
  const { version, build } = JSON.parse(readFileSync(regular(root, 'release.json'), 'utf8'))
  return version + '+' + build
}

async function digest(path: string) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path, { highWaterMark: 1024 * 1024 })) hash.update(chunk)
  return hash.digest('hex')
}

function temporary(parent: string) { return mkdtempSync(join(parent, `.placing-${process.pid}-`)) }

function publish(next: string, destination: string) {
  try { renameSync(next, destination) } catch (error) {
    if (!['EEXIST', 'ENOTEMPTY'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error
  }
}

async function discardInterrupted(parent: string) {
  for (const entry of await readdir(parent, { withFileTypes: true })) {
    const match = partialName.exec(entry.name)
    if (!entry.isDirectory() || !match) continue
    try { process.kill(Number(match[1]), 0) } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ESRCH') await rm(join(parent, entry.name), { recursive: true, force: true })
    }
  }
}

// An enabled plugin or a terminal may need these before the much larger dependency tree is available.
async function programs(source: string, parent: string, build: string, signal: AbortSignal) {
  const root = join(parent, createHash('sha256').update(build).digest('hex'))
  if (identity(source) !== build) throw problem()
  const original = regular(source, 'node')
  const script = regular(source, plugin)
  if (!lstatSync(root, { throwIfNoEntry: false })) {
    const next = temporary(parent)
    try {
      await copyDistribution(original, join(next, 'node'), signal)
      copyFileSync(script, join(next, 'plugin.mjs'))
      copyFileSync(join(source, 'release.json'), join(next, 'release.json'))
      if (identity(next) !== build) throw problem()
      signal.throwIfAborted()
      publish(next, root)
    } finally { await rm(next, { recursive: true, force: true }) }
  }
  secure(root, 'directory')
  if (realpathSync(root) !== root || identity(root) !== build) throw problem()
  const node = regular(root, 'node')
  const worker = regular(root, 'plugin.mjs')
  const stat = lstatSync(node)
  if (!(stat.mode & 0o100) || (stat.mode & 0o022) || stat.uid !== process.getuid?.() || stat.nlink !== 1 ||
      !readFileSync(worker).equals(readFileSync(script)) || await digest(node) !== await digest(original)) throw problem()
  return { node, worker }
}

export interface Distribution { node: string; worker: string; entry: string }

function verifyPackages(root: string, source: string) {
  const entry = regular(root, worker)
  if (realpathSync(entry) !== entry || !readFileSync(entry).equals(readFileSync(regular(source, worker)))) throw problem()
  for (const [name, file] of Object.entries(entries)) {
    const pkg = realpathSync(join(root, modules, name))
    if (!pkg.startsWith(root + sep)) throw problem()
    const manifest = JSON.parse(readFileSync(regular(pkg, 'package.json'), 'utf8'))
    if (manifest.name !== '@getpaseo/' + name || manifest.version !== release) throw new PaseoRuntimeError('oa:runtime.version')
    regular(pkg, file)
  }
  return { entry, daemon: realpathSync(join(root, modules, 'server')) }
}

async function dependencies(source: string, tools: Awaited<ReturnType<typeof programs>>, build: string,
  signal: AbortSignal, copy: typeof copyDistribution): Promise<Distribution> {
  const root = dirname(tools.node)
  const packages = join(root, 'packages')
  if (!lstatSync(packages, { throwIfNoEntry: false })) {
    const temp = temporary(dirname(root))
    try {
      const next = join(temp, 'packages')
      await copy(join(source, 'packages'), next, signal)
      signal.throwIfAborted()
      if (identity(source) !== build || !lstatSync(next).isDirectory()) throw problem()
      // Workspace aliases for the browser and CLI point outside packages. Neither app belongs to the daemon.
      const aliases = join(next, 'oa/node_modules/.pnpm/node_modules/@openatelier')
      for (const name of ['web', 'cli']) {
        const link = join(aliases, name)
        if (lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink()) {
          if (!realpathSync(dirname(link)).startsWith(next + sep)) throw problem()
          await rm(link)
        }
      }
      for (const item of await readdir(next, { recursive: true, withFileTypes: true })) {
        if (!item.isSymbolicLink()) continue
        const path = join(item.parentPath, item.name)
        if (isAbsolute(readlinkSync(path)) || !realpathSync(path).startsWith(next + sep)) throw problem()
      }
      const { daemon } = verifyPackages(temp, source)
      // The daemon must neither overwrite the user's CLI skills nor load bundled plugins.
      const dist = join(daemon, 'dist/server')
      await rm(join(dist, 'skills'), { recursive: true, force: true })
      await rm(join(dist, 'builtin-plugins'), { recursive: true, force: true })
      mkdirSync(join(dist, 'builtin-plugins'), { mode: 0o700 })
      signal.throwIfAborted()
      publish(next, packages)
    } finally { await rm(temp, { force: true, recursive: true }) }
  }
  const { entry } = verifyPackages(root, source)
  return { ...tools, entry }
}

/** backend.lock excludes another backend. Only a daemon retained by the guard can still use an older build. */
async function prune(root: string, current: string) {
  const parent = dirname(current)
  const entries = await readdir(parent, { withFileTypes: true })
  const old = entries.filter(item => item.isDirectory() && versionName.test(item.name) && join(parent, item.name) !== current)
  if (!old.length) return
  let active: string | undefined
  try {
    const fd = openLock(join(root, 'paseo.lock'), 'recover')
    closeSync(fd)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EAGAIN') return
    const { stage } = readLease(root)
    if (!stage?.runtime) return
    active = stage.runtime
  }
  for (const item of old) {
    const path = join(parent, item.name)
    if (active === path) continue
    const temp = temporary(parent)
    renameSync(path, join(temp, 'retired'))
    await rm(temp, { force: true, recursive: true })
  }
}

/** One operation per backend, with a fresh attempt after interruption or a repaired disk. */
export function distribution(root: string, build?: string, source = bundle, copy = copyDistribution) {
  const abort = new AbortController()
  const { signal } = abort
  function once<T>(operation: () => Promise<T>) {
    let task: Promise<T> | undefined
    return {
      get() {
        return task ??= operation().catch((error) => {
          task = undefined
          if (signal.aborted) throw new PaseoRuntimeError('oa:runtime.closed')
          if (error instanceof PaseoRuntimeError) throw error
          throw problem((error as NodeJS.ErrnoException).code)
        })
      },
      async finish() { await task?.catch(() => {}) },
    }
  }
  const tools = once(async () => {
    signal.throwIfAborted()
    if (!build?.includes('+')) {
      // An installed package without a usable manifest must not fall back to workspace symlinks.
      if (source.endsWith('/Contents/Resources/server') || process.execPath === join(source, 'node') ||
          lstatSync(join(source, 'release.json'), { throwIfNoEntry: false })) throw problem()
      return
    }
    const parent = directory(join(directory(join(root, 'run')), 'server-app'))
    await discardInterrupted(parent)
    return programs(source, parent, build, signal)
  })
  const files = once(async () => {
    signal.throwIfAborted()
    const paths = await tools.get()
    if (!paths || !build) return
    // Only called after the guard has finished any pending start or stop.
    await prune(root, dirname(paths.node)).catch(() => {})
    return dependencies(source, paths, build, signal, copy)
  })
  return {
    programs: tools.get, ready: files.get,
    async close() { abort.abort(); await Promise.all([tools.finish(), files.finish()]) },
  }
}
