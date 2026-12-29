import type { Socket } from 'node:net'
import { closed, serve } from './channel.ts'
import type { Control, Decision, Opening } from './types.ts'

export class Ownership {
  private current?: Socket | undefined
  private transferring = false
  private timer: NodeJS.Timeout
  private readonly finish: () => void
  private readonly handoverMs: number
  onOpen?: (event: Opening) => Promise<Decision>

  constructor(finish: () => void, initialMs = 10_000, handoverMs = 60_000) {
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
        return
      }
      if (socket !== this.current) throw new Error('看守已经更换')
      switch (message.type) {
        case 'handover': this.transferring = true; return
        case 'settled': this.transferring = false; return
        case 'focus':
        case 'update': return this.onOpen?.(message) ?? null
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
