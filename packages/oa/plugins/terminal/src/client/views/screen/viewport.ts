import { TerminalScreen, type ScreenOptions } from './index.ts'

interface ViewportOptions extends Omit<ScreenOptions, 'gpu'> {
  /** Subscribe the visible screen to its session and return the unsubscribe operation. */
  attach(screen: TerminalScreen): () => void
}

/** A stable tab host whose screen and subscription exist only while visible or being moved. */
export class TerminalViewport {
  private readonly host: HTMLElement
  private readonly options: ViewportOptions
  private active?: { screen: TerminalScreen; detach: () => void }
  private visible = false
  private dragging = false
  private scale = 1

  constructor(host: HTMLElement, options: ViewportOptions) {
    this.host = host
    this.options = options
  }

  onHide() {
    this.visible = false
    if (!this.dragging) this.release()
  }

  onShow() {
    this.visible = true
    if (this.active || this.dragging) return
    const screen = new TerminalScreen(this.host, { ...this.options, gpu: true }, this.scale)
    try {
      this.active = { screen, detach: this.options.attach(screen) }
    } catch (error) {
      screen.dispose()
      throw error
    }
  }

  onZoom(scale: number, reason?: 'resize') {
    this.scale = scale
    this.active?.screen.setScale(scale, reason)
  }

  onDragStart() {
    this.dragging = true
    this.active?.screen.setDragging(true)
  }

  onDragEnd() {
    this.dragging = false
    if (this.visible) this.onShow()
    else this.release()
    this.active?.screen.setDragging(false)
  }

  focus() {
    this.active?.screen.terminal.focus()
  }

  private release() {
    const active = this.active
    if (!active) return
    this.active = undefined
    try { active.detach() } finally { active.screen.dispose() }
  }

  dispose() {
    this.release()
  }
}
