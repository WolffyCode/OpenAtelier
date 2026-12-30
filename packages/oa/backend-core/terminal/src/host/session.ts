import { basename } from 'node:path'
import type { Records } from './records.ts'
import { Shadow } from './screen.ts'
import { openShell } from './shell.ts'
import type { TerminalDown, TerminalInfo, TerminalPalette } from '@openatelier/contracts-backend'
import type { TerminalCreate } from '../protocol.ts'

type Shell = ReturnType<typeof openShell>
interface Prompt {
  getSnapshot(): Pick<TerminalInfo, 'title' | 'cwd' | 'program' | 'attention'>
  subscribe(listener: () => void): () => void
  rename(title: string): void
  dispose(): void
}

export interface ShellHost {
  Prompt: new (shell: Shell, shadow: Shadow, title: string) => Prompt
}

export class Session {
  readonly info: TerminalInfo
  readonly ready: Shell['registered']
  private readonly changed: () => void
  private readonly fallbackTitle: string
  private shell?: Shell
  private shadow?: Shadow
  private prompt?: Prompt
  private unsubscribe?: () => void
  private failure?: string
  private finalScreen?: Extract<TerminalDown, { type: 'screen' }>
  private closing = false
  private disposed?: Promise<void>

  constructor(host: ShellHost, records: Records, options: TerminalCreate, palette: TerminalPalette, full: boolean, changed: () => void) {
    const { id, title, cwd, cols, rows, shell, env } = options
    this.changed = changed
    this.fallbackTitle = basename(shell)
    this.info = {
      id, cwd, cols, rows, title: title || this.fallbackTitle, program: null, state: 'running', exitCode: null,
      attention: false, startedAt: new Date().toISOString(),
    }
    try {
      if (full) throw new Error('已经开了 64 个，关掉几个再开')
      this.shell = openShell(records, { id, cwd, cols, rows, shell, env })
    } catch (error) {
      this.info.state = 'failed'
      this.failure = (error as Error).message
      this.ready = Promise.resolve(undefined)
      return
    }
    this.ready = this.shell.registered
    try {
      this.shadow = new Shadow(this.shell.terminal, palette, options.history, options.notice)
      const prompt = new host.Prompt(this.shell, this.shadow, title)
      this.prompt = prompt
      Object.assign(this.info, prompt.getSnapshot())
      this.unsubscribe = prompt.subscribe(() => {
        Object.assign(this.info, prompt.getSnapshot())
        this.changed()
      })
    } catch (error) {
      void this.close().catch(() => records.log('终端初始化失败后收尾失败'))
      throw error
    }
    const shadow = this.shadow
    void this.shell.done.then(async ({ code, reason }) => {
      if (this.closing) return
      if (reason) this.finalScreen = await shadow.finalScreen(reason)
      if (this.closing) return
      this.info.exitCode = code
      this.info.state = reason ? 'failed' : 'ended'
      if (reason) this.failure = reason
      this.changed()
    }).catch(() => records.log('终端退出后清理失败'))
  }

  setPalette(palette: TerminalPalette) { this.shadow?.setPalette(palette) }

  rename(title: string) {
    if (this.prompt) return this.prompt.rename(title)
    this.info.title = title || this.fallbackTitle
    this.changed()
  }

  /** Registration allows immediate attachment. Only the shell can rule out an early startup failure. */
  get started() { return this.shell?.started ?? Promise.resolve(false) }

  get failureReason() { return this.failure }

  showFailure(send: (frame: TerminalDown) => void) {
    if (!this.failure) return
    const { cols, rows } = this.info
    send(this.finalScreen ?? { type: 'screen', sequence: 0, text: this.failure, cols, rows })
    send({ type: 'size', cols, rows, mine: false })
  }

  async attach(send: (frame: TerminalDown) => void) {
    if (this.failure) return
    return this.shadow!.attach((frame) => {
      if (frame.type === 'size' && (this.info.cols !== frame.cols || this.info.rows !== frame.rows)) {
        this.info.cols = frame.cols
        this.info.rows = frame.rows
        this.changed()
      }
      send(frame)
    })
  }

  async close() {
    this.closing = true
    try {
      // Until the shell accepts shutdown the existing screen must remain usable on retry.
      if (this.info.state === 'running') await this.shell?.close()
    } catch (error) {
      if (!this.disposed) this.closing = false
      throw error
    }
    await (this.disposed ??= this.dispose())
  }

  release() {
    this.closing = true
    this.shell?.release()
    return this.disposed ??= this.dispose()
  }

  private async dispose() {
    this.unsubscribe?.()
    this.prompt?.dispose()
    await this.shadow?.dispose()
  }
}
