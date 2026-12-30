import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { closeSync, constants, lstatSync, openSync, readFileSync, readSync, realpathSync, writeSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { readLines } from './lines.ts'
import { GuardError } from './errors.ts'
import type { Launch } from './types.ts'

/** Running code can outlive the files it was loaded from. Only a new process needs those files. */
export function verifyInstallation(installed: Launch['installed']) {
  if (!installed) return
  const replaced = new GuardError('程序已经换成新版，请重新打开', 'oa:launch.replaced')
  try {
    if ('directory' in installed) {
      const { dev, ino } = lstatSync(installed.directory, { bigint: true })
      if (`${dev}:${ino}` === installed.identity) return
    } else if (readFileSync(installed.file, 'utf8') === installed.content) return
  } catch { throw replaced }
  throw replaced
}

function digest(path: string) {
  const hash = createHash('sha256')
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW)
  try {
    const bytes = Buffer.allocUnsafe(1024 * 1024)
    for (;;) {
      const n = readSync(fd, bytes)
      if (!n) return hash.digest('hex')
      hash.update(bytes.subarray(0, n))
    }
  } finally { closeSync(fd) }
}

/** A request cannot choose another interpreter, another build, a symlink or a different executable at the expected name. */
export function verifyNode(config: Launch, name: string, node: string, program: string) {
  const denied = new GuardError('对话服务的 Node 路径或内容不匹配')
  try {
    const id = createHash('sha256').update(config.version).digest('hex')
    const parent = join(config.root, 'run/server-app', id)
    if (!config.installed || !('file' in config.installed) || name !== 'paseo' || node !== join(parent, 'node') ||
        program !== join(parent, 'packages/oa/paseo-service/runtime/lib/worker.js') ||
        realpathSync(program) !== program || realpathSync(node) !== node) throw denied
    const directory = lstatSync(parent)
    if (!directory.isDirectory() || directory.uid !== process.getuid?.() || (directory.mode & 0o077)) throw denied
    for (const path of ['packages/oa/paseo-service/runtime/lib/worker.js', 'packages/oa/backend-core/guard/lib/worker.js']) {
      const cached = join(parent, path)
      if (realpathSync(cached) !== cached || !lstatSync(cached).isFile() ||
          !readFileSync(cached).equals(readFileSync(join(dirname(config.installed.file), path)))) throw denied
    }
    const stat = lstatSync(node)
    if (!stat.isFile() || stat.uid !== process.getuid?.() || stat.nlink !== 1 || !(stat.mode & 0o100) || (stat.mode & 0o022) ||
        readFileSync(join(parent, 'release.json'), 'utf8') !== config.installed.content ||
        digest(node) !== digest(process.execPath)) throw denied
  } catch { throw denied }
}

export async function startup<T>(): Promise<T> {
  let input = ''
  process.stdin.setEncoding('utf8')
  for await (const chunk of process.stdin) input += chunk
  return JSON.parse(input)
}

export function ready(value: unknown) {
  try {
    writeSync(3, JSON.stringify(value) + '\n')
  } catch (error) {
    // The launching window is free to leave before the guard finishes opening.
    const code = (error as NodeJS.ErrnoException).code
    if (code !== 'EPIPE' && code !== 'ECONNRESET') throw error
  }
}

export function launch<T>(entry: URL, options: unknown, env: NodeJS.ProcessEnv, cwd: string, node = process.execPath) {
  const child = spawn(node, [fileURLToPath(entry)], {
    cwd, env, detached: true, stdio: ['pipe', 'ignore', 'ignore', 'pipe'],
  })
  const result = Promise.withResolvers<T>()
  const exited = new Promise<string>(resolve => child.once('exit', (code, signal) => resolve(signal ?? `退出码 ${code}`)))
  child.once('error', result.reject)
  child.stdin!.once('error', result.reject)
  child.stdin!.end(JSON.stringify(options))
  const pipe = child.stdio[3]
  if (!(pipe instanceof Readable)) throw new GuardError('无法读取启动结果')
  pipe.once('error', result.reject)
  pipe.once('close', () => result.reject(new GuardError('进程启动时退出')))
  readLines(pipe, (line) => {
    try {
      const message = JSON.parse(line)
      if (message.error) result.reject(new GuardError(message.error, message.code))
      else result.resolve(message)
    } catch {
      result.reject(new GuardError('无法读取启动结果'))
    }
  })
  const opened = result.promise.finally(() => pipe.destroy())
  return { child, opened, exited }
}
