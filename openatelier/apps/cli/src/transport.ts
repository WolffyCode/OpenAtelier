import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, realpathSync } from 'node:fs'
import { createConnection } from 'node:net'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { apiWire, type Json } from '@openatelier/contracts-plugin'

export class CommandError extends Error {
  readonly code: string
  readonly remote?: Record<string, unknown>
  constructor(code: string, message: string, remote?: Record<string, unknown>) {
    super(message)
    this.code = code
    this.remote = remote
  }
}
const offline = () => new CommandError('oa:error.offline','OpenAtelier 未启动或后端服务不可用')
const invalid = () => new CommandError('oa:error.forbidden','本机连接信息不可信，请重新启动 OpenAtelier')
const malformed = () => new CommandError('oa:error.invalid','后端服务返回了无效回执')
const maxSize = 4 * 1024 * 1024

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function directory(path: string): string {
  const canonical = realpathSync(path)
  const stat = lstatSync(path)
  if (!stat.isDirectory() || stat.uid !== process.getuid?.() || (stat.mode & 0o077) !== 0) throw invalid()
  return canonical
}

/** No host, command, or arbitrary endpoint can be provided on the command line. */
function discover(root: string) {
  try {
    if (!isAbsolute(root)) throw invalid()
    const base = directory(root)
    const run = directory(join(base,'run'))
    if (run !== join(base,'run')) throw invalid()
    const file = openSync(join(run,'backend.json'), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    try {
      const info = fstatSync(file)
      if (!info.isFile() || info.uid !== process.getuid?.() || info.nlink !== 1 || (info.mode & 0o777) !== 0o600 || info.size > 4096) {
        throw invalid()
      }
      const address: unknown = JSON.parse(readFileSync(file,'utf8'))
      if (!isRecord(address) || typeof address.socket !== 'string' || typeof address.token !== 'string'
        || !/^[a-zA-Z0-9_-]{32,128}$/u.test(address.token) || !isAbsolute(address.socket)) throw invalid()
      const socket = resolve(address.socket)
      const parent = directory(dirname(socket))
      const tmp = realpathSync('/tmp')
      if (![tmp,realpathSync(tmpdir()),run].includes(dirname(parent)) || !/^oa-cli-[\w-]+$/u.test(parent.slice(parent.lastIndexOf('/')+1))) {
        throw invalid()
      }
      if (realpathSync(socket) !== join(parent,'backend.sock')) throw invalid()
      const stat = lstatSync(socket)
      if (!stat.isSocket() || stat.uid !== process.getuid?.() || (stat.mode & 0o077) !== 0) throw invalid()
      return { socket, token:address.token }
    } finally {
      closeSync(file)
    }
  } catch (error) {
    if (error instanceof CommandError) throw error
    if (isRecord(error) && error.code === 'ENOENT') throw offline()
    throw invalid()
  }
}

function reply(data: string): unknown {
  let frame: unknown
  try { frame = JSON.parse(data) } catch { throw malformed() }
  if (!isRecord(frame)) throw malformed()
  if (frame.ok === true && Object.hasOwn(frame,'value')) return frame.value
  if (frame.ok !== false || !isRecord(frame.error)) throw malformed()
  const { code, message } = frame.error
  if (typeof message !== 'string' || typeof frame.error.name !== 'string') throw malformed()
  throw new CommandError(typeof code === 'string' ? code : frame.error.name, message, frame.error)
}

export type Request = { method: typeof apiWire.list } | { method: typeof apiWire.invoke; id:string; input:Json }

/** One bounded exchange per socket. An interrupted write is never replayed. */
export async function exchange(root: string, request: Request): Promise<unknown> {
  const address = discover(root)
  const data = JSON.stringify({...request,token:address.token}) + '\n'
  if (Buffer.byteLength(data) > maxSize) throw new CommandError('oa:error.invalid','请求过大')
  return new Promise((accept,reject) => {
    const socket = createConnection(address.socket)
    let sent = false
    let finished = false
    let bytes = 0
    const parts: Buffer[] = []
    const failed = () => {
      if (sent && request.method === apiWire.invoke) return new CommandError('oa:error.unconfirmed','未收到回执，请先核实执行结果')
      return offline()
    }
    function finish(reason?: Error) {
      if (finished) return
      finished = true
      clearTimeout(deadline)
      socket.destroy()
      if (reason) { reject(reason); return }
      try { accept(reply(Buffer.concat(parts).toString('utf8'))) } catch (error) { reject(error) }
    }
    const deadline = setTimeout(() => finish(failed()),30_000)
    socket.on('connect',() => {
      sent = true
      socket.write(data)
    })
    socket.on('data',(chunk: Buffer) => {
      bytes += chunk.length
      if (bytes > maxSize) { finish(malformed()); return }
      parts.push(chunk)
      if (chunk.includes(10)) finish()
    })
    socket.on('end',() => finish(failed()))
    socket.on('error',() => finish(failed()))
    socket.on('close',() => finish(failed()))
  })
}
