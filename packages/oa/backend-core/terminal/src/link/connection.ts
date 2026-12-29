import { connect, type Socket } from 'node:net'
import { readLines } from '@openatelier/backend-core-guard'
import type { TerminalEndpoint } from '../host/records.ts'
import type { TerminalDown, TerminalInfo, TerminalPalette, TerminalUp } from '@openatelier/contracts-backend'
import { terminalProtocol, type TerminalCommand, type TerminalReply } from '../protocol.ts'
import type { Roster } from '../host/roster.ts'

type Result = TerminalInfo | undefined
interface View {
  send(message: TerminalDown): void
  end(error?: Error): void
}

export class Connection {
  private readonly socket: Socket
  private readonly pending = new Map<number, PromiseWithResolvers<Result>>()
  private readonly views = new Map<number, View>()
  private readonly onRoster: (roster: Roster) => void
  private readonly report: (error: unknown) => void
  private sequence = 0
  readonly ready: Promise<void>
  readonly done: Promise<void>

  constructor(
    endpoint: TerminalEndpoint, tabs: string[] | null, palette: TerminalPalette,
    onRoster: (roster: Roster) => void, report: (error: unknown) => void,
  ) {
    this.onRoster = onRoster
    this.report = report
    this.socket = connect(endpoint.path)
    readLines(this.socket, (line) => {
      try {
        this.receive(JSON.parse(line))
      } catch (error) {
        this.socket.destroy(error as Error)
      }
    })
    this.socket.on('error', report)
    this.done = new Promise(resolve => this.socket.once('close', () => {
      for (const pending of this.pending.values()) pending.reject(new Error('终端连接已断开'))
      this.pending.clear()
      for (const view of this.views.values()) view.end(new Error('终端连接已断开'))
      this.views.clear()
      resolve()
    }))
    this.ready = this.send(++this.sequence, { type: 'hello', token: endpoint.token, protocol: terminalProtocol, tabs, palette })
      .then(() => undefined)
  }

  private receive(reply: TerminalReply) {
    switch (reply.type) {
      case 'roster': return this.onRoster(reply)
      case 'frame': {
        const view = this.views.get(reply.stream)
        if (!view) return
        void this.deliver(view, reply)
        return
      }
      case 'end':
        this.views.get(reply.stream)?.end(reply.error === undefined ? undefined : new Error(reply.error))
        this.views.delete(reply.stream)
        return
      case 'result':
      case 'error': {
        const pending = this.pending.get(reply.seq)
        if (!pending && reply.type === 'error') return this.report(new Error(reply.message))
        if (!pending) throw new Error('无法匹配终端请求编号')
        this.pending.delete(reply.seq)
        if (reply.type === 'error') pending.reject(new Error(reply.message))
        else pending.resolve(reply.value)
      }
    }
  }

  private async deliver(view: View, frame: Extract<TerminalReply, { type: 'frame' }>) {
    try {
      await view.send(frame.message)
    } catch (error) {
      this.detach(frame.stream, error as Error)
      this.report(error)
    }
  }

  async request<T extends TerminalInfo | void>(command: Exclude<TerminalCommand, { type: 'input' }>) {
    await this.ready
    return this.send(++this.sequence, command) as Promise<T>
  }

  private async send(seq: number, command: TerminalCommand) {
    if (this.socket.destroyed) throw new Error('终端连接已断开')
    const frame = JSON.stringify({ seq, command }) + '\n'
    const pending = Promise.withResolvers<Result>()
    this.pending.set(seq, pending)
    this.socket.write(frame)
    return pending.promise
  }

  private async input(stream: number, message: TerminalUp) {
    if (this.socket.destroyed || !this.views.has(stream)) throw new Error('终端连接已断开')
    // Successful keystrokes have no reply. Never retain a pending promise for them.
    const command: TerminalCommand = { type: 'input', stream, message }
    this.socket.write(JSON.stringify({ seq: ++this.sequence, command }) + '\n')
  }

  private detach(stream: number, error?: Error) {
    const view = this.views.get(stream)
    if (!view) return
    view.end(error)
    this.views.delete(stream)
    void this.request({ type: 'detach', stream }).catch(this.report)
  }

  async attach(id: string, send: View['send']) {
    await this.ready
    const stream = ++this.sequence
    const { promise: done, resolve: end } = Promise.withResolvers<Error | undefined>()
    this.views.set(stream, { send, end })
    try {
      await this.send(stream, { type: 'attach', id })
    } catch (error) {
      this.views.delete(stream)
      throw error
    }
    return {
      done,
      input: (message: TerminalUp) => this.input(stream, message),
      close: () => this.detach(stream),
    }
  }

  dispose() { this.socket.destroy() }
}
