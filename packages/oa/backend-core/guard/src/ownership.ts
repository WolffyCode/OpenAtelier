import type { Socket } from 'node:net'
import { closed, serve } from './channel.ts'
import type { Context, Control } from './types.ts'
import { GuardError } from './errors.ts'

const firstClaimMs = 10_000
const transferMs = 60_000

export class Ownership {
  started: Promise<void> = Promise.resolve()
  private current?: Socket | undefined
  private transferring = false
  private timer: NodeJS.Timeout
  private readonly finish: () => void
  private readonly handoverMs: number
  onOpen?: Parameters<Context['onOpen']>[0]
  onUpdate?: Parameters<Context['onUpdate']>[0]

  constructor(finish: () => void, initialMs = firstClaimMs, handoverMs = transferMs) {
    this.finish = finish
    this.handoverMs = handoverMs
    this.timer = setTimeout(finish, initialMs)
  }

  accept(socket: Socket) {
    void closed(socket).then(() => this.disconnected(socket))
    serve<Control>(socket, async (message) => {
      if (message.type === 'claim') {
        clearTimeout(this.timer)
        this.current = socket
        return this.started
      }
      if (socket !== this.current) throw new GuardError('看守已经更换')
      switch (message.type) {
        case 'stop': this.finish(); return
        case 'handover': this.transferring = true; return
        case 'settled': this.transferring = false; return
        case 'opened': return await this.onOpen?.() ?? null
        case 'update': return await this.onUpdate?.(message.versions) ?? null
      }
    })
  }

  private disconnected(socket: Socket) {
    if (socket !== this.current) return
    this.current = undefined
    if (!this.transferring) return this.finish()
    this.timer = setTimeout(this.finish, this.handoverMs)
  }
}
