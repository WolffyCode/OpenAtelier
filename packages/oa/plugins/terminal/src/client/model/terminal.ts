import {
  terminalApis, type TerminalCreateInput, type TerminalDown, type TerminalInfo, type TerminalUp,
} from '@openatelier/contracts-backend'
import type { TabRecord } from '@openatelier/frontend-canvas'
import type { Business } from '@openatelier/frontend-plugin-kernel'
import type { Roster } from './roster.ts'
import { canRetry, retryMs } from './retry.ts'
import { fontSizes, readTabState, type TerminalTabState } from './state.ts'

/** Another window that shows the terminal has this long to close the tab before this one does. */
const ownerCloseMs = 1000

/** What a view draws. Each result tells whether the text was parsed and given a frame. */
export interface TerminalViewer {
  /** Replace everything drawn so far. */
  screen(cols: number, rows: number, text: string): Promise<boolean>
  output(text: string): Promise<boolean>
  size(cols: number, rows: number): unknown
}

export interface TerminalSnapshot {
  /** Null before the shell exists, and while the connection is down. */
  info: TerminalInfo | null
  /** The size of this tab, or else the default. */
  fontSize: number
}

interface TerminalHost {
  api: Business
  roster: Roster
  save(id: string, state: TerminalTabState): void
  close(id: string): void
}

type Attachment = ReturnType<Business['connect']>
type Step = 'create' | 'attach'

/**
 * One terminal tab. It outlives its views: a view attaches while it shows, and the shell is not aware of any of them.
 * The tab id is the terminal id.
 */
export class TerminalModel {
  readonly commands = {
    text: (text: string) => this.send({ type: 'text', text }),
    /** Legacy mouse reports. Each character stands for one byte. */
    bytes: (bytes: string) => this.send({ type: 'bytes', bytes }),
    /** Propose the size measured by the view. The host answers with the one that holds. */
    resize: (cols: number, rows: number) => this.resize(cols, rows),
    enter: () => this.setFocused(true),
    leave: () => this.setFocused(false),
    point: () => this.point(),
    clear: () => this.send({ type: 'clear' }),
    /** Null returns to the default. */
    setFontSize: (size: number | null) => this.setFontSize(size),
  }

  private readonly id: string
  private readonly host: TerminalHost
  private readonly listeners = new Set<() => void>()
  private state: TerminalTabState
  private name: string
  /** The name the backend has. Undefined after a failed rename. */
  private sentName: string | undefined = ''
  private snapshot: TerminalSnapshot
  private viewer: TerminalViewer | undefined
  private measured: { cols: number; rows: number } | undefined
  private stream: Attachment | undefined
  private isWritable = false
  private isCreating = false
  private isFocused = false
  /** Whether the size of the terminal follows this window, the last one to be entered. */
  private isOwner = false
  /** The view already shows why the shell could not start. */
  private isFailureShown = false
  private retry: { step: Step; timer: ReturnType<typeof setTimeout> } | undefined
  private closing: ReturnType<typeof setTimeout> | undefined

  constructor(tab: TabRecord, host: TerminalHost) {
    this.id = tab.id
    this.host = host
    this.state = readTabState(tab.state)
    this.name = tab.name ?? ''
    this.snapshot = this.read()
  }

  getSnapshot() { return this.snapshot }

  subscribe(listener: () => void) {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /**
   * Show the terminal, starting its shell if there is none. Call `commands.resize` first or soon after: a shell starts
   * at the size of its view. A tab has one viewer. A later one takes over.
   * @returns Stop showing it. The program goes on.
   */
  attach(viewer: TerminalViewer) {
    this.detach()
    this.viewer = viewer
    this.isFailureShown = false
    this.advance()
    return () => { if (this.viewer === viewer) this.detach() }
  }

  private detach() {
    this.viewer = undefined
    this.isFocused = false
    this.cancelRetry()
    this.release()
  }

  private release() {
    const { stream } = this
    this.stream = undefined
    this.isWritable = false
    this.isOwner = false
    void stream?.release()
  }

  /** Take over the tab record, which another window may have changed. */
  update(tab: TabRecord) {
    this.state = readTabState(tab.state)
    this.name = tab.name ?? ''
    this.settle()
  }

  /** Follow the roster. */
  refresh() {
    const info = this.host.roster.get(this.id)
    if (info && this.isOwner && info.cwd !== this.state.cwd) this.save({ ...this.state, cwd: info.cwd })
    this.settle()
  }

  /** Runs while the shell is replacing its canvas, too, so nothing here may change the canvas. */
  private settle() {
    const info = this.host.roster.get(this.id)
    if (info?.state === 'ended') this.close()
    if (info && this.name !== this.sentName) void this.rename()
    this.publish()
    this.advance()
  }

  get title() {
    const title = this.host.roster.get(this.id)?.title
    if (title !== undefined) return title
    const { cwd } = this.state
    return cwd === undefined ? '终端' : cwd.split('/').at(-1) || cwd
  }

  get needsAttention() { return this.host.roster.get(this.id)?.attention ?? false }

  private read(): TerminalSnapshot {
    return { info: this.host.roster.get(this.id) ?? null, fontSize: this.state.fontSize ?? fontSizes.default }
  }

  private publish() {
    const next = this.read()
    if (JSON.stringify(next) === JSON.stringify(this.snapshot)) return
    this.snapshot = next
    for (const listener of [...this.listeners]) listener()
  }

  private save(state: TerminalTabState) {
    this.state = state
    this.host.save(this.id, state)
  }

  private setFontSize(size: number | null) {
    const { fontSize: _, ...rest } = this.state
    this.save(size === null ? rest : { ...rest, fontSize: size })
    this.publish()
  }

  private async rename() {
    const { name } = this
    this.sentName = name
    try {
      await this.host.api.invoke(terminalApis.rename.id, { id: this.id, title: name })
    } catch {
      // The next change of the roster sends it again.
      if (this.sentName === name) this.sentName = undefined
    }
  }

  /** Take the next step towards a drawn terminal. Nothing is taken for missing before the roster is known. */
  private advance() {
    const isReady = this.viewer && this.measured && this.host.roster.isKnown
    if (!isReady || this.stream || this.isCreating || this.closing) return
    const info = this.host.roster.get(this.id)
    if (info?.state === 'failed' && this.isFailureShown) return
    const step: Step = info ? 'attach' : 'create'
    if (this.retry?.step === step) return
    this.cancelRetry()
    if (step === 'create') void this.create(this.measured!)
    else this.connect()
  }

  private async create(size: { cols: number; rows: number }) {
    const { name, state } = this
    const input: TerminalCreateInput = { id: this.id, cwd: state.cwd ?? '', shell: state.shell ?? '', title: name, ...size }
    this.isCreating = true
    try {
      await this.host.api.invoke(terminalApis.create.id, input)
      this.sentName = name
    } catch (error) {
      return this.repeatLater('create', error)
    } finally { this.isCreating = false }
    // The answer can arrive ahead of the roster that lists the terminal.
    if (this.viewer && !this.stream) this.connect()
  }

  private connect() {
    try {
      this.stream = this.host.api.connect(terminalApis.attach.id, { id: this.id })
    } catch (error) {
      return this.repeatLater('attach', error)
    }
    void this.receive(this.stream)
  }

  private async receive(stream: Attachment) {
    let failure: unknown
    try {
      await stream.opened
      if (this.stream !== stream) return
      this.isWritable = true
      this.send({ type: 'size', ...this.measured! })
      if (this.isFocused) this.send({ type: 'enter' })
      for await (const frame of stream) {
        if (this.stream !== stream) return
        this.draw(stream, frame as TerminalDown)
      }
    } catch (error) { failure = error }
    if (this.stream !== stream) return
    // Only a program that ended, or a tab closed in another window, ends the stream without a reason.
    if (!failure) this.close()
    this.release()
    if (!failure) return
    const info = this.host.roster.get(this.id)
    // The roster may have dropped the terminal while its stream was still there.
    if (!info) this.advance()
    else if (info.state === 'failed') this.isFailureShown = true
    else this.repeatLater('attach', failure)
  }

  private draw(stream: Attachment, frame: TerminalDown) {
    const viewer = this.viewer!
    switch (frame.type) {
      case 'screen': void this.acknowledge(stream, frame.sequence, viewer.screen(frame.cols, frame.rows, frame.text)); break
      case 'output': void this.acknowledge(stream, frame.sequence, viewer.output(frame.text)); break
      case 'size':
        this.isOwner = frame.mine
        viewer.size(frame.cols, frame.rows)
        break
    }
  }

  private async acknowledge(stream: Attachment, sequence: number, drawn: Promise<boolean>) {
    // The kernel handles a failed view. It did not process the frame.
    try {
      if (!await drawn) return
    } catch { return }
    if (this.stream !== stream) return
    try {
      this.send({ type: 'processed', sequence })
    } catch (error) {
      // The channel can close before receive() reads its end.
      if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'oa:error.conflict') throw error
    }
  }

  /** Keys typed while disconnected are lost on purpose. Sent later, they could reach another program. */
  private send(message: TerminalUp) {
    if (this.isWritable) this.stream!.send(message)
  }

  private resize(cols: number, rows: number) {
    this.measured = { cols, rows }
    this.send({ type: 'size', cols, rows })
    this.advance()
  }

  private setFocused(isFocused: boolean) {
    this.isFocused = isFocused
    this.send({ type: isFocused ? 'enter' : 'leave' })
  }

  /** The size follows the last window pointed at. Another one can have taken it while this one kept its focus. */
  private point() {
    if (this.isFocused && !this.isOwner) this.send({ type: 'enter' })
  }

  /** Always later: a tab closed during a reconcile would be put back by the canvas being drawn. */
  private close() {
    const isLeftToOwner = this.viewer && !this.isOwner
    this.closing ??= setTimeout(() => this.host.close(this.id), isLeftToOwner ? ownerCloseMs : 0)
  }

  private repeatLater(step: Step, error: unknown) {
    if (!this.viewer || !canRetry(error)) return
    this.cancelRetry()
    const timer = setTimeout(() => {
      this.retry = undefined
      this.advance()
    }, retryMs)
    this.retry = { step, timer }
  }

  private cancelRetry() {
    clearTimeout(this.retry?.timer)
    this.retry = undefined
  }

  dispose() {
    this.detach()
    clearTimeout(this.closing)
    this.listeners.clear()
  }
}
