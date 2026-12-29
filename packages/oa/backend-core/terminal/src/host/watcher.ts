import type { TerminalDown } from '../protocol.ts'

type Frame = Exclude<TerminalDown, { type: 'size' }>
export const windowBytes = 512 * 1024
const silenceMs = 500

export interface Size { cols: number; rows: number }

export class Watcher {
  size: Size
  private readonly send: (message: TerminalDown) => void
  private readonly changed: () => void
  private readonly refresh: () => void
  private readonly pending = new Map<number, number>()
  private readonly waiting: TerminalDown[] = []
  private timer: NodeJS.Timeout | undefined
  private snapshot: number | undefined
  private state: 'active' | 'suspended' | 'refreshing' | 'closed' = 'active'
  private outstanding = 0

  constructor(size: Size, send: (message: TerminalDown) => void, changed: () => void, refresh: () => void) {
    this.size = size
    this.send = send
    this.changed = changed
    this.refresh = refresh
  }

  get bytes() { return this.outstanding }
  get active() { return this.state !== 'closed' }

  private arm() {
    if (this.timer || !this.pending.size) return
    this.timer = setTimeout(() => {
      this.timer = undefined
      this.state = 'suspended'
      this.waiting.length = 0
      this.outstanding = 0
      this.changed()
    }, silenceMs)
  }

  private reset() {
    clearTimeout(this.timer)
    this.timer = undefined
    this.snapshot = undefined
    this.pending.clear()
    this.waiting.length = 0
    this.outstanding = 0
  }

  screen(build: () => Extract<Frame, { type: 'screen' }>) {
    if (!this.active || this.state === 'suspended') return
    if (this.snapshot !== undefined) {
      // A clear cannot put a second full snapshot in flight.
      this.state = 'refreshing'
      this.waiting.length = 0
      this.outstanding = 0
      this.changed()
      return
    }
    this.reset()
    this.state = 'active'
    const frame = build()
    this.snapshot = frame.sequence
    this.pending.set(frame.sequence, 0)
    this.arm()
    this.send(frame)
    this.changed()
  }

  publish(frame: Exclude<TerminalDown, { type: 'screen' }>, bytes = 0) {
    if (this.state !== 'active') return
    if (frame.type === 'output') this.outstanding += bytes
    if (this.snapshot !== undefined) {
      this.waiting.push(frame)
      return
    }
    if (frame.type === 'output') {
      this.pending.set(frame.sequence, bytes)
      this.arm()
    }
    this.send(frame)
  }

  processed(sequence: number) {
    if (!this.pending.has(sequence)) return
    if (this.state !== 'active') {
      this.reset()
      this.state = 'refreshing'
      this.refresh()
      return
    }
    clearTimeout(this.timer)
    this.timer = undefined
    for (const [number, bytes] of this.pending) {
      if (number > sequence) break
      this.outstanding -= bytes
      this.pending.delete(number)
    }
    if (this.snapshot === sequence) {
      this.snapshot = undefined
      for (const frame of this.waiting.splice(0)) {
        if (frame.type === 'output') this.pending.set(frame.sequence, Buffer.byteLength(frame.text))
        this.send(frame)
      }
    }
    this.arm()
    this.changed()
  }

  close() {
    this.state = 'closed'
    this.reset()
    this.changed()
  }
}
