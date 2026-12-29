/** Adapted from packages/oa/component-terminal/src/client/view/TerminalScreen.tsx at 42559876 (MIT). */
import { Terminal, type ITheme } from '@xterm/xterm'
import { WebglAddon } from '@xterm/addon-webgl'
import { solarizedDark } from '../colors.ts'
import { useDomColors } from './dom-colors.ts'
import { alignColumns, measure } from './metrics.ts'
import { silenceQueries } from './queries.ts'
import { installStyles } from './styles.ts'

interface ScreenOptions {
  gpu: boolean
  onText(text: string): void
  onSize(cols: number, rows: number): void
}

function enableGPU(terminal: Terminal) {
  const renderer = new WebglAddon()
  renderer.onContextLoss(() => {
    console.warn('Terminal WebGL context lost; using DOM rendering')
    renderer.dispose()
  })
  try {
    terminal.loadAddon(renderer)
  } catch (error) {
    renderer.dispose()
    console.warn('Terminal WebGL initialization failed; using DOM rendering', error)
  }
}

/** One visible terminal surface. Screen replacements and subsequent output share the same write order. */
export class TerminalScreen {
  readonly terminal: Terminal
  readonly element = document.createElement('div')
  private readonly observer: ResizeObserver
  private readonly removeStyles: () => void
  private readonly columns
  private readonly options: ScreenOptions
  private cell = measure('Monaco', 12)
  private pending = Promise.resolve()
  private measured?: { cols: number; rows: number }
  private disposed = false

  constructor(parent: HTMLElement, options: ScreenOptions) {
    this.options = options
    this.element.className = 'oa-terminal-screen'
    parent.append(this.element)
    const { fontFamily, fontSize, lineHeight } = this.cell
    const terminal = this.terminal = new Terminal({
      fontFamily, fontSize, lineHeight, scrollback: 10000,
      cursorStyle: 'block', cursorInactiveStyle: 'outline', cursorBlink: false,
      drawBoldTextInBrightColors: false, allowProposedApi: true,
    })
    this.setTheme(solarizedDark)
    silenceQueries(terminal)
    // xterm 6.0 waits for first focus to initialize even the inactive cursor. Visible panes must not steal focus.
    const { coreService } = (terminal as Terminal & { _core: { coreService: { isCursorInitialized: boolean } } })._core
    coreService.isCursorInitialized = true
    terminal.open(this.element)
    useDomColors(terminal)
    this.removeStyles = installStyles(this.element.querySelector<HTMLElement>('.xterm-screen')!)
    this.columns = alignColumns(terminal)
    if (options.gpu) enableGPU(terminal)
    terminal.onData(options.onText)
    this.observer = new ResizeObserver(() => this.reportSize())
    this.observer.observe(this.element)
    this.reportSize()
  }

  /** @param theme - Terminal colors, including the surface outside the character grid. */
  setTheme(theme: ITheme & { background: string; foreground: string }) {
    this.element.style.setProperty('--oa-terminal-background', theme.background)
    this.element.style.setProperty('--oa-terminal-foreground', theme.foreground)
    this.element.style.setProperty('--oa-terminal-blue', theme.blue ?? solarizedDark.blue)
    this.element.style.setProperty('--oa-terminal-white', theme.brightWhite ?? solarizedDark.brightWhite)
    this.terminal.options.theme = theme
  }

  /** @param family - Primary family. @param size - Font size in CSS pixels. */
  setFont(family: string, size: number) {
    this.cell = measure(family, size)
    const { fontFamily, fontSize, lineHeight } = this.cell
    this.terminal.options = { fontFamily, fontSize, lineHeight }
    this.reportSize()
  }

  private reportSize() {
    const style = getComputedStyle(this.element)
    const cols = Math.floor((this.element.clientWidth - 2 * parseFloat(style.paddingLeft)) / this.cell.width)
    const rows = Math.floor((this.element.clientHeight - 2 * parseFloat(style.paddingTop)) / this.cell.height)
    if (cols < 1 || rows < 1) return
    if (cols === this.measured?.cols && rows === this.measured.rows) return
    this.measured = { cols, rows }
    this.options.onSize(cols, rows)
  }

  /**
   * @param cols - Host columns.
   * @param rows - Host rows.
   * @param text - Serialized history and screen.
   * @returns Whether parsing and a frame opportunity completed before disposal.
   */
  screen(cols: number, rows: number, text: string) {
    this.pending = this.pending.then(() => {
      if (this.disposed) return
      this.terminal.reset()
      this.terminal.resize(cols, rows)
    })
    return this.output(text)
  }

  /** @param cols - Host columns. @param rows - Host rows. @returns Completion after preceding writes. */
  size(cols: number, rows: number) {
    this.pending = this.pending.then(() => {
      if (!this.disposed) this.terminal.resize(cols, rows)
    })
    return this.pending
  }

  /** @param text - Ordered program output. @returns Whether parsing and a frame opportunity completed before disposal. */
  output(text: string) {
    this.pending = this.pending.then(() => this.parseOutput(text))
    // DECSET 2026 can hold painting until the next block. Flow control cannot wait for onRender.
    const processed = this.pending.then(() => new Promise<boolean>(resolve => requestAnimationFrame(() => resolve(!this.disposed))))
    return processed
  }

  private async parseOutput(text: string) {
    // xterm yields between writes, not inside a single write. Keep a large replay interruptible.
    const chunk = 64 * 1024
    for (let offset = 0; offset < text.length; offset += chunk) {
      if (this.disposed) return
      await new Promise<void>(resolve => this.terminal.write(text.slice(offset, offset + chunk), resolve))
    }
  }

  /** Release the surface without affecting its process. */
  dispose() {
    this.disposed = true
    this.observer.disconnect()
    this.columns.dispose()
    this.removeStyles()
    this.terminal.dispose()
    this.element.remove()
  }
}
