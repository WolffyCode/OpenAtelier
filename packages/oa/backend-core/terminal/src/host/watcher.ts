import type { TerminalDown } from '@openatelier/contracts-backend'

type Screen = Extract<TerminalDown, { type: 'screen' }>
type Change = Exclude<TerminalDown, Screen>
export const windowBytes = 512 * 1024
const silenceMs = 500

export interface Size { cols: number; rows: number }

export class Watcher {
  size: Size
  focused = false
  private readonly send: (message: TerminalDown) => void
  private readonly changed: () => void
  private readonly refresh: () => void
  private readonly pending = new Map<number, number>()
  private readonly waiting: Change[] = []
  private timer: NodeJS.Timeout | undefined
  private snapshot: number | undefined
  private state: 'active' | 'suspended' | 'missed' | 'closed' = 'active'
  private outstanding = 0

  constructor(size: Size, send: (message: TerminalDown) => void, changed: () => void, refresh: () => void) {
    this.size = size
    this.send = send
    this.changed = changed
    this.refresh = refresh
  }

  // A snapshot is allowed to take arbitrarily long. Its deferred output cannot throttle other viewers.
  get bytes() { return this.snapshot === undefined && this.state === 'active' ? this.outstanding : 0 }
  get active() { return this.state !== 'closed' }

  private arm() {
    if (this.timer || !this.pending.size || this.snapshot !== undefined) return
    this.timer = setTimeout(() => {
      this.timer = undefined
      this.state = 'suspended'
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

  private missed() {
    this.state = 'missed'
    this.waiting.length = 0
    this.outstanding = 0
    this.changed()
  }

  screen(build: () => Screen, mine: boolean) {
    if (!this.active) return
    if (this.snapshot !== undefined || this.state === 'suspended' || (this.state === 'missed' && this.pending.size)) {
      return this.missed()
    }
    this.reset()
    this.state = 'active'
    const frame = build()
    this.snapshot = frame.sequence
    this.send(frame)
    if (this.active) this.send({ type: 'size', cols: frame.cols, rows: frame.rows, mine })
    this.changed()
  }

  publish(frame: Change, bytes = 0) {
    if (this.state === 'suspended') return this.missed()
    if (this.state !== 'active') return
    if (this.snapshot !== undefined) {
      this.outstanding += bytes
      if (this.outstanding >= windowBytes) return this.missed()
      this.waiting.push(frame)
      return
    }
    if (frame.type === 'output') {
      this.outstanding += bytes
      this.pending.set(frame.sequence, bytes)
      this.arm()
    }
    this.send(frame)
  }

  processed(sequence: number) {
    if (this.snapshot !== sequence && !this.pending.has(sequence)) return
    if (this.state === 'missed') {
      this.reset()
      this.refresh()
      return
    }
    this.state = 'active'
    clearTimeout(this.timer)
    this.timer = undefined
    if (this.snapshot === sequence) {
      this.snapshot = undefined
      this.outstanding = 0
      for (const frame of this.waiting.splice(0)) {
        this.publish(frame, frame.type === 'output' ? Buffer.byteLength(frame.text) : 0)
      }
    } else {
      for (const [number, bytes] of this.pending) {
        if (number > sequence) break
        this.outstanding -= bytes
        this.pending.delete(number)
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
