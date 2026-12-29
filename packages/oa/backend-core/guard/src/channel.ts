import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { writeSync } from 'node:fs'
import { connect, createServer, type Socket } from 'node:net'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'

export function endpoint(root: string) {
  const path = join(root, 'run', 'guard', randomUUID().slice(0, 8) + '.sock')
  if (Buffer.byteLength(path) > 103) throw new Error('OA_DATA_ROOT 太长，本机连接地址不能超过 103 字节')
  return path
}

export async function listen(path: string, accept: (socket: Socket) => void) {
  const server = createServer(accept).listen(path)
  await once(server, 'listening')
  return server
}

export class GuardError extends Error {}

export function failure(error: unknown): string {
  if (error instanceof GuardError) return error.message
  const code = (error as NodeJS.ErrnoException | null)?.code
  return code && /^E[A-Z0-9_]+$/.test(code) ? code : '启动或通信失败'
}

export function closed(socket: Socket) {
  return new Promise<void>(resolve => socket.once('close', () => resolve()))
}

export function serve<T>(socket: Socket, handle: (request: T) => Promise<unknown>) {
  const lines = createInterface({ input: socket })
  lines.on('error', () => socket.destroy())
  lines.on('line', async (line) => {
    try {
      const value = await handle(JSON.parse(line))
      if (!socket.destroyed) socket.write(JSON.stringify({ value }) + '\n')
    } catch (error) {
      if (!socket.destroyed) socket.end(JSON.stringify({ error: failure(error) }) + '\n')
    }
  })
}

/** Each side sends its next request only after the previous reply. */
export class Channel {
  readonly socket: Socket
  readonly done: Promise<void>
  private readonly lines: AsyncIterator<string>

  constructor(path: string) {
    this.socket = connect(path)
    this.done = closed(this.socket)
    this.lines = createInterface({ input: this.socket })[Symbol.asyncIterator]()
  }

  async request<T>(request: unknown): Promise<T> {
    if (this.socket.destroyed) throw new Error('连接已断开')
    this.socket.write(JSON.stringify(request) + '\n')
    const line = await this.lines.next()
    if (line.done) throw new Error('对方已经退出')
    const reply = JSON.parse(line.value)
    if (reply.error) throw new GuardError(reply.error)
    return reply.value
  }

  close() { this.socket.destroy() }
}

export async function startup<T>(): Promise<T> {
  let input = ''
  process.stdin.setEncoding('utf8')
  for await (const chunk of process.stdin) input += chunk
  return JSON.parse(input)
}

// fd 3 carries a single readiness reply, never the worker's stdout or stderr.
export function ready(value: unknown) {
  writeSync(3, JSON.stringify(value) + '\n')
}

export async function launch<T>(entry: URL, options: unknown, env: NodeJS.ProcessEnv): Promise<T> {
  const child = spawn(process.execPath, [fileURLToPath(entry)], {
    env, detached: true, stdio: ['pipe', 'ignore', 'ignore', 'pipe'],
  })
  const result = Promise.withResolvers<T>()
  const exited = new Promise<void>(resolve => child.once('exit', () => resolve()))
  child.once('error', result.reject)
  child.stdin!.once('error', result.reject)
  child.stdin!.end(JSON.stringify(options))
  const pipe = child.stdio[3]
  if (!(pipe instanceof Readable)) throw new Error('无法读取启动结果')
  const lines = createInterface({ input: pipe })
  lines.once('error', result.reject)
  lines.once('line', (line) => {
    const message = JSON.parse(line)
    if (message.error) result.reject(new GuardError(message.error))
    else result.resolve(message)
  })
  lines.once('close', () => result.reject(new Error('进程启动时退出')))
  try {
    const value = await result.promise
    if (value && typeof value === 'object' && 'state' in value && (value.state === 'focused' || value.state === 'cancelled')) {
      await exited
    }
    return value
  } finally {
    pipe.destroy()
    child.unref()
  }
}
