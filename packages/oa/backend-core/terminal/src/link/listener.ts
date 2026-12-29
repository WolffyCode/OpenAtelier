import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { chmod, mkdir } from 'node:fs/promises'
import { createServer, type Socket } from 'node:net'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import type { Context } from '@openatelier/backend-core-guard'
import { Records, type TerminalEndpoint } from '../host/records.ts'
import type { Attachment } from '../host/screen.ts'
import { terminalProtocol, type TerminalReply, type TerminalRequest } from '../protocol.ts'
import { Registry, type Roster } from './roster.ts'
import type { Session, ShellHost } from './session.ts'

type Stream = { session: Session; attachment: Attachment }

class Peer {
  private readonly socket: Socket
  private readonly registry: Registry
  private readonly streams = new Map<number, Stream>()
  private authenticated = false

  constructor(socket: Socket, registry: Registry, token: string) {
    this.socket = socket
    this.registry = registry
    const lines = createInterface({ input: socket })
    lines.on('error', () => socket.destroy())
    socket.once('close', () => {
      for (const stream of this.streams.values()) stream.attachment.close()
      this.streams.clear()
    })
    lines.on('line', (line) => {
      if (!socket.writable) return
      try {
        const request: TerminalRequest = JSON.parse(line)
        const { command } = request
        if (!this.authenticated) {
          if (command.type !== 'hello' || command.token !== token || command.protocol !== terminalProtocol) {
            this.send({ type: 'error', seq: request.seq, message: '终端连接验证失败' })
            socket.end()
            return
          }
          this.authenticated = true
        } else if (command.type === 'hello') {
          this.send({ type: 'error', seq: request.seq, message: '终端连接已经验证' })
          socket.end()
          return
        }
        void this.request(request)
      } catch {
        socket.destroy()
      }
    })
  }

  private send(message: TerminalReply) {
    if (this.socket.writable) this.socket.write(JSON.stringify(message) + '\n')
  }

  private end(stream: number, session?: Session) {
    this.streams.get(stream)?.attachment.close()
    this.streams.delete(stream)
    if (session?.failureReason) {
      session.showFailure(message => this.send({ type: 'frame', stream, message }))
      this.send({ type: 'end', stream, error: session.failureReason })
      return
    }
    this.send({ type: 'end', stream })
  }

  publish(roster: Roster) {
    if (!this.authenticated) return
    for (const [stream, { session }] of this.streams) {
      const { id, state } = session.info
      if (state === 'running' && (roster.hidden.includes(id) || roster.items.some(item => item.id === id))) continue
      this.end(stream, session)
    }
    this.send(roster)
  }

  private async request(request: TerminalRequest) {
    const { seq } = request
    try {
      const value = await this.handle(request)
      if (request.command.type === 'input') return
      if (value === undefined) this.send({ type: 'result', seq })
      else this.send({ type: 'result', seq, value })
    } catch (error) {
      this.send({ type: 'error', seq, message: (error as Error).message })
    }
  }

  private async handle({ seq, command }: TerminalRequest) {
    switch (command.type) {
      case 'hello':
        this.registry.setPalette(command.palette)
        return this.registry.setTabs(command.tabs)
      case 'palette': return this.registry.setPalette(command.palette)
      case 'tabs': return this.registry.setTabs(command.tabs)
      case 'create': return this.registry.create(command.options, command.full)
      case 'close': return this.registry.close(command.id)
      case 'rename': return this.registry.get(command.id).rename(command.title)
      case 'insert': return this.registry.get(command.id).insert(command.text, command.timeoutMs)
      case 'attach': {
        const { id } = command
        const session = this.registry.get(id, true)
        const attachment = await session.attach(message => this.send({ type: 'frame', stream: seq, message }))
        if (attachment) this.streams.set(seq, { session, attachment })
        if (this.socket.destroyed || session.info.state !== 'running') this.end(seq, session)
        return
      }
      case 'input': {
        const view = this.streams.get(command.stream)
        if (!view) throw new Error('终端连接已断开')
        return view.attachment.input(command.message)
      }
      case 'detach':
        if (this.streams.has(command.stream)) this.end(command.stream)
        return
    }
  }
}

export async function listenTerminal(host: ShellHost & Pick<Context, 'root' | 'previousExit'> & { version: string }) {
  const directory = join(host.root, 'run', 'terminal')
  const path = join(directory, randomBytes(4).toString('hex') + '.sock')
  if (Buffer.byteLength(path) > 103) throw new Error('OA_DATA_ROOT 太长，本机连接地址不能超过 103 字节')
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const endpoint: TerminalEndpoint = {
    path, protocol: terminalProtocol, version: host.version, token: randomBytes(32).toString('hex'),
  }
  const peers = new Map<Socket, Peer>()
  let registry: Registry | undefined
  const server = createServer((socket) => {
    if (!registry) return socket.destroy()
    peers.set(socket, new Peer(socket, registry, endpoint.token))
    socket.once('close', () => peers.delete(socket))
  }).listen(path)
  await once(server, 'listening')
  const disconnect = () => { for (const socket of peers.keys()) socket.destroy() }
  try {
    await chmod(path, 0o600)
    const records = await Records.open(host.root, endpoint, host.previousExit)
    const active = new Registry(host, records, (roster) => {
      for (const peer of peers.values()) peer.publish(roster)
    })
    registry = active
    return {
      disconnect,
      async dispose() {
        server.close()
        disconnect()
        await active.dispose()
        records.dispose()
      },
    }
  } catch (error) {
    server.close()
    throw error
  }
}
