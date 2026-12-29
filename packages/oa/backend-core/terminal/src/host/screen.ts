// Adapted from OpenAtelier 4255987620, packages/api/terminal-controller/src/terminal.ts (MIT, see NOTICE).
import headless from '@xterm/headless'
import serialize from '@xterm/addon-serialize'
import type { IPty } from 'node-pty'
import type { TerminalDown, TerminalPalette, TerminalUp } from '@openatelier/contracts-backend'
import { Colors } from './colors.ts'
import { modeSuffix } from './modes.ts'
import { EscapeBoundary } from './escape.ts'
import { Watcher, windowBytes, type Size } from './watcher.ts'

const pasteBytes = 8 * 1024 * 1024
const batchMs = 4

export interface Attachment {
  input(message: TerminalUp): void
  close(): void
}

/** One output queue per PTY. Only this emulator answers the program's queries. */
export class Shadow {
  readonly emulator: headless.Terminal
  private readonly boundary = new EscapeBoundary()
  private readonly pty: IPty
  private readonly colors: Colors
  private readonly serializer = new serialize.SerializeAddon()
  private readonly watchers = new Set<Watcher>()
  private readonly data: { dispose(): void }
  private readonly enterListeners = new Set<() => void>()
  private owner: Watcher | undefined
  private sequence = 0
  private tail = Promise.resolve()
  private buffered = ''
  private bufferedBytes = 0
  private pending = 0
  private timer: NodeJS.Timeout | undefined
  private paused = false
  private capacity: PromiseWithResolvers<void> | undefined
  private serialized: string | undefined

  constructor(terminal: IPty, palette: TerminalPalette, history: number, notice: string | null) {
    this.pty = terminal
    this.emulator = new headless.Terminal({
      allowProposedApi: true, cols: terminal.cols, rows: terminal.rows, scrollback: history,
    })
    this.emulator.loadAddon(this.serializer)
    this.emulator.onData(text => terminal.write(text))
    this.colors = new Colors(this.emulator, palette, text => terminal.write(text))
    if (notice) this.append(notice + '\r\n')
    this.data = terminal.onData(text => this.boundary.push(text, chunk => this.append(chunk)))
  }

  setPalette(palette: TerminalPalette) { this.colors.palette = palette }

  get focused() {
    for (const watcher of this.watchers) if (watcher.focused) return true
    return false
  }

  onEnter(listener: () => void) {
    this.enterListeners.add(listener)
    return () => this.enterListeners.delete(listener)
  }

  get size() { return { cols: this.emulator.cols, rows: this.emulator.rows } }

  private get backlog() {
    let max = 0
    for (const watcher of this.watchers) max = Math.max(max, watcher.bytes)
    return max
  }

  private flow() {
    this.capacity?.resolve()
    this.capacity = undefined
    const pause = this.pending + this.backlog >= windowBytes
    if (pause === this.paused) return
    this.paused = pause
    if (pause) this.pty.pause()
    else this.pty.resume()
  }

  private append(text: string) {
    const bytes = Buffer.byteLength(text)
    if (bytes + this.bufferedBytes > windowBytes) this.flush()
    this.pending += bytes
    this.bufferedBytes += bytes
    this.buffered += text
    this.flow()
    if (this.paused) this.flush()
    else this.timer ??= setTimeout(() => this.flush(), batchMs)
  }

  private flush() {
    clearTimeout(this.timer)
    this.timer = undefined
    if (!this.buffered) return
    const text = this.buffered
    const bytes = this.bufferedBytes
    this.buffered = ''
    this.bufferedBytes = 0
    this.tail = this.tail.then(async () => {
      this.serialized = undefined
      await new Promise<void>(resolve => this.emulator.write(text, resolve))
      // A snapshot acknowledgement can release queued frames during the asynchronous parse.
      while (this.backlog + bytes > windowBytes) {
        this.capacity = Promise.withResolvers<void>()
        await this.capacity.promise
      }
      const frame = { type: 'output' as const, sequence: ++this.sequence, text }
      this.pending -= bytes
      for (const watcher of this.watchers) watcher.publish(frame, bytes)
      this.flow()
    })
  }

  private enqueue(work: () => void | Promise<void>) {
    this.flush()
    this.tail = this.tail.then(work)
    return this.tail
  }

  private frame(): Extract<TerminalDown, { type: 'screen' }> {
    // Flatten the serializer's rope: retaining its per-cell fragments costs much more than the frame.
    this.serialized ??= Buffer.from(this.colors.prefix() + this.serializer.serialize() + modeSuffix(this.emulator)).toString()
    return { type: 'screen', ...this.size, sequence: this.sequence, text: this.serialized }
  }

  private snapshot(watcher: Watcher) {
    watcher.screen(() => this.frame(), watcher === this.owner)
  }

  /** Called after PTY exit. Cancel an unfinished escape so the diagnostic is always ordinary text. */
  async finalScreen(reason: string) {
    this.boundary.release(chunk => this.append(chunk))
    this.append('\x18\r\n' + reason)
    await this.drain()
    return this.frame()
  }

  async attach(send: (frame: TerminalDown) => void): Promise<Attachment> {
    const close = () => {
      if (!watcher.active) return
      if (watcher === this.owner) this.owner = undefined
      this.watchers.delete(watcher)
      watcher.close()
    }
    const deliver = (frame: TerminalDown) => {
      try {
        const sent: unknown = send(frame)
        if (sent instanceof Promise) void sent.catch(close)
      } catch { close() }
    }
    const watcher: Watcher = new Watcher(this.size, deliver, () => this.flow(), () => {
      void this.enqueue(() => this.snapshot(watcher))
    })
    await this.enqueue(() => {
      watcher.size = this.size
      this.watchers.add(watcher)
      this.snapshot(watcher)
    })
    return {
      input: (message) => { if (watcher.active) this.input(watcher, message) },
      close,
    }
  }

  private resize(size: Size) {
    const owner = this.owner
    this.pty.resize(size.cols, size.rows)
    void this.enqueue(() => {
      this.serialized = undefined
      this.emulator.resize(size.cols, size.rows)
      for (const watcher of this.watchers) watcher.publish({ type: 'size', ...size, mine: watcher === owner })
    })
  }

  private clear() {
    void this.enqueue(async () => {
      this.serialized = undefined
      this.emulator.clear()
      // xterm skips clear at row zero with no history. Erase below it without moving the line editor.
      if (this.emulator.rows > 1) {
        await new Promise<void>(resolve => this.emulator.write('\x1b7\x1b[m\x1b[r\x1b[2;1H\x1b[J\x1b8', resolve))
      }
      ++this.sequence
      for (const watcher of this.watchers) this.snapshot(watcher)
    })
  }

  private input(watcher: Watcher, message: TerminalUp) {
    switch (message.type) {
      case 'text':
        if (Buffer.byteLength(message.text) > pasteBytes) throw new Error('内容太大，没有粘贴')
        this.pty.write(message.text)
        return
      case 'bytes':
        if (/[^\x00-\xff]/u.test(message.bytes)) throw new Error('无效的终端字节')
        this.pty.write(Buffer.from(message.bytes, 'latin1'))
        return
      case 'processed': return watcher.processed(message.sequence)
      case 'clear': return this.clear()
      case 'leave': watcher.focused = false; return
      case 'enter':
        watcher.focused = true
        for (const listener of this.enterListeners) listener()
        this.owner = watcher
        return this.resize(watcher.size)
      case 'size':
        this.owner ??= watcher
        watcher.size = { cols: message.cols, rows: message.rows }
        if (this.owner === watcher) this.resize(watcher.size)
    }
  }

  drain() {
    this.flush()
    return this.tail
  }

  async dispose() {
    this.data.dispose()
    this.boundary.release(chunk => this.append(chunk))
    for (const watcher of this.watchers) watcher.close()
    this.watchers.clear()
    this.enterListeners.clear()
    await this.drain()
    this.emulator.dispose()
  }
}
