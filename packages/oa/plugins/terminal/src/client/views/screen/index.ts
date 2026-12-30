/** Adapted from packages/oa/component-terminal/src/client/view/TerminalScreen.tsx at 42559876 (MIT). */
import { solarizedDark, terminalHistory, type TerminalColors } from '@openatelier/contracts-backend'
import { Terminal } from '@xterm/xterm'
import { WebglAddon } from '@xterm/addon-webgl'
import { xtermTheme } from '../colors.ts'
import { useDomColors } from './dom-colors.ts'
import { alignColumns, fitRaster, measure, rasterFont } from './metrics.ts'
import { useGridCoordinates } from './mouse.ts'
import { silenceQueries } from './queries.ts'
import { installStyles } from './styles.ts'

export interface ScreenOptions {
  gpu: boolean
  onText(text: string): void
  onSize(cols: number, rows: number): void
}

// Leave capacity for other canvas components in the same browser window.
const maxContexts = 12
let contexts = 0

/** One visible terminal surface. Screen replacements and subsequent output share the same write order. */
export class TerminalScreen {
  readonly terminal: Terminal
  readonly element = document.createElement('div')
  private readonly observer: ResizeObserver
  private readonly removeStyles: () => void
  private readonly columns
  private readonly options: ScreenOptions
  private cell = measure('Monaco', 12)
  private renderer?: WebglAddon
  private scale = 1
  private requestedScale = 1
  private redraw?: number
  private dragging = false
  private pending = Promise.resolve()
  private measured?: { cols: number; rows: number }
  private disposed = false

  constructor(parent: HTMLElement, options: ScreenOptions, scale = 1) {
    this.scale = this.requestedScale = scale
    this.options = options
    this.element.className = 'oa-terminal-screen'
    parent.append(this.element)
    const terminal = this.terminal = new Terminal({
      ...rasterFont(this.cell, scale), scrollback: terminalHistory,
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
    useGridCoordinates(terminal)
    this.removeStyles = installStyles(this.element.querySelector<HTMLElement>('.xterm-screen')!)
    this.columns = alignColumns(terminal, () => this.cell.width * this.scale)
    if (options.gpu) this.setGPU(true)
    fitRaster(terminal, this.cell)
    terminal.onResize(() => fitRaster(terminal, this.cell))
    terminal.onData(options.onText)
    // xterm bounds a selection by the height it last drew. Redraw before its own handler sees the press.
    this.element.addEventListener('mousedown', () => this.applyScale(), { capture: true })
    this.observer = new ResizeObserver(() => this.reportSize())
    this.observer.observe(this.element)
    this.reportSize()
  }

  setGPU(enabled: boolean) {
    if (!enabled) {
      this.releaseGPU()
      return
    }
    if (this.renderer || contexts >= maxContexts) return
    const renderer = new WebglAddon()
    renderer.onContextLoss(() => {
      console.warn('Terminal WebGL context lost; using DOM rendering')
      this.releaseGPU()
    })
    try {
      this.terminal.loadAddon(renderer)
      this.renderer = renderer
      contexts++
    } catch (error) {
      renderer.dispose()
      console.warn('Terminal WebGL initialization failed; using DOM rendering', error)
    }
  }

  private releaseGPU() {
    if (!this.renderer) return
    const canvas = this.element.querySelector<HTMLCanvasElement>('.xterm-screen > canvas:not([class])')!
    const gl = canvas.getContext('webgl2')
    this.renderer.dispose()
    this.renderer = undefined
    contexts--
    // Removing a canvas alone leaves the context active until the next garbage collection.
    if (gl && !gl.isContextLost()) gl.getExtension('WEBGL_lose_context')?.loseContext()
  }

  setDragging(dragging: boolean) {
    this.dragging = dragging
    if (dragging) return
    this.reportSize()
    this.setScale(this.requestedScale)
  }

  setScale(scale: number, reason?: 'resize') {
    this.requestedScale = scale
    if (reason === 'resize') return this.applyScale()
    clearTimeout(this.redraw)
    this.redraw = window.setTimeout(() => this.applyScale(), 150)
  }

  private applyScale() {
    clearTimeout(this.redraw)
    if (this.dragging || this.requestedScale === this.scale) return
    this.scale = this.requestedScale
    this.renderFont()
  }

  /** @param colors - Also color the surface outside the character grid and the search field. */
  setTheme(colors: TerminalColors) {
    this.element.style.setProperty('--oa-terminal-background', colors.background)
    this.element.style.setProperty('--oa-terminal-foreground', colors.foreground)
    this.element.style.setProperty('--oa-terminal-blue', colors.indexed[4]!)
    this.element.style.setProperty('--oa-terminal-white', colors.indexed[15]!)
    this.terminal.options.theme = xtermTheme(colors)
  }

  /** @param family - Primary family. @param size - Font size in CSS pixels. */
  setFont(family: string, size: number) {
    this.cell = measure(family, size)
    this.renderFont()
    this.reportSize()
  }

  private renderFont() {
    this.terminal.options = rasterFont(this.cell, this.scale)
    fitRaster(this.terminal, this.cell)
  }

  private reportSize() {
    if (this.dragging) return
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

  private parseOutput(text: string) {
    // Queue the next slice from the parse callback, while xterm's time-sliced writer is still active.
    // Waiting for a promise between slices drains its queue and starts a new browser timer each time.
    const chunk = 64 * 1024
    return new Promise<void>((resolve, reject) => {
      let offset = 0
      const next = () => {
        if (this.disposed || offset >= text.length) return resolve()
        const part = text.slice(offset, offset + chunk)
        offset += part.length
        try { this.terminal.write(part, next) } catch (error) { reject(error) }
      }
      next()
    })
  }

  /** Release the surface without affecting its process. */
  dispose() {
    this.disposed = true
    clearTimeout(this.redraw)
    this.observer.disconnect()
    this.releaseGPU()
    this.columns.dispose()
    this.removeStyles()
    this.terminal.dispose()
    this.element.remove()
  }
}
