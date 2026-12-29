import { windowBytes } from './watcher.ts'

type State = 'text' | 'esc' | 'csi' | 'osc' | 'string' | 'terminator'

/** Retain only a trailing incomplete instruction, never a growing log of completed sequences. */
export class EscapeBoundary {
  private state: State = 'text'
  private held = ''
  private bytes = 0

  private step(code: number): State {
    if (code === 0x18 || code === 0x1a || code === 0x9c) return 'text'
    if (this.state === 'osc' || this.state === 'string') {
      if (code === 0x1b) return 'terminator'
      if (code === 7 && this.state === 'osc') return 'text'
      return this.state
    }
    if (code === 0x1b) return 'esc'
    if (code === 0x9b) return 'csi'
    if (code === 0x9d) return 'osc'
    if (code === 0x90 || code === 0x98 || code === 0x9e || code === 0x9f) return 'string'
    if (this.state === 'csi') return code >= 0x40 && code <= 0x7e ? 'text' : 'csi'
    if (this.state === 'esc' || this.state === 'terminator') {
      if (code === 0x5b) return 'csi'
      if (code === 0x5d) return 'osc'
      if ([0x50, 0x58, 0x5e, 0x5f].includes(code)) return 'string'
      return code >= 0x30 ? 'text' : 'esc'
    }
    return 'text'
  }

  push(text: string, emit: (complete: string) => void) {
    let complete = 0
    for (let i = 0; i < text.length; i++) {
      this.state = this.step(text.charCodeAt(i))
      if (this.state === 'text') complete = i + 1
    }
    // An unterminated control string cannot hold more than one output window.
    if (this.bytes + Buffer.byteLength(text) > windowBytes) this.release(emit)
    if (complete) {
      emit(this.held + text.slice(0, complete))
      this.held = ''
      this.bytes = 0
    }
    const rest = text.slice(complete)
    this.held += rest
    this.bytes += Buffer.byteLength(rest)
  }

  release(emit: (chunk: string) => void) {
    if (this.held) emit(this.held)
    this.held = ''
    this.bytes = 0
  }
}
