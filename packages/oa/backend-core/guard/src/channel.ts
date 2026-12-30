import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { chmodSync } from 'node:fs'
import { connect, createServer, type Socket } from 'node:net'
import { join } from 'node:path'
import { readLines } from './lines.ts'
import { GuardError, problem } from './errors.ts'

const socketPathBytes = 103

export function endpoint(root: string, directory: 'guard' | 'terminal' = 'guard') {
  const path = join(root, 'run', directory, randomUUID().slice(0, 8) + '.sock')
  if (Buffer.byteLength(path) > socketPathBytes) throw new GuardError(`OA_DATA_ROOT 太长，本机连接地址不能超过 ${socketPathBytes} 字节`)
  return path
}

export async function listen(path: string, accept: (socket: Socket) => void) {
  const server = createServer(accept).listen(path)
  await once(server, 'listening')
  chmodSync(path, 0o600)
  return server
}

export function closed(socket: Socket) {
  return new Promise<void>(resolve => socket.once('close', () => resolve()))
}

export function serve<T>(socket: Socket, handle: (request: T) => Promise<unknown>) {
  socket.on('error', () => socket.destroy())
  readLines(socket, async (line) => {
    let id: number | undefined
    try {
      const request = JSON.parse(line)
      id = request.id
      const value = await handle(request.body)
      if (!socket.destroyed) socket.write(JSON.stringify({ id, value }) + '\n')
    } catch (error) {
      if (!socket.destroyed) socket.write(JSON.stringify({ id, ...problem(error) }) + '\n')
    }
  })
}

export class Channel {
  readonly socket: Socket
  readonly done: Promise<void>
  private sequence = 0
  private readonly pending = new Map<number, PromiseWithResolvers<unknown>>()

  constructor(path: string) {
    this.socket = connect(path)
    this.done = closed(this.socket)
    this.socket.on('error', error => this.rejectAll(error))
    readLines(this.socket, line => this.reply(line))
    void this.done.then(() => this.rejectAll(new GuardError('连接已断开')))
  }

  private reply(line: string) {
    try {
      const { id, error, code, value } = JSON.parse(line)
      const result = this.pending.get(id)
      if (!result) throw new GuardError('无法匹配请求编号')
      this.pending.delete(id)
      if (error) result.reject(new GuardError(error, code))
      else result.resolve(value)
    } catch (error) {
      this.rejectAll(error)
      this.close()
    }
  }

  private rejectAll(error: unknown) {
    for (const result of this.pending.values()) result.reject(error)
    this.pending.clear()
  }

  async request<T>(body: unknown): Promise<T> {
    if (this.socket.destroyed) throw new GuardError('连接已断开')
    const id = ++this.sequence
    const frame = JSON.stringify({ id, body }) + '\n'
    const result = Promise.withResolvers<unknown>()
    this.pending.set(id, result)
    this.socket.write(frame)
    return result.promise as Promise<T>
  }

  close() { this.socket.destroy() }
}
