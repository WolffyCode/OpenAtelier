/** A best-effort window position, independent of the shared layout and its write receipts. */
import { methods, parseLayoutView, type Backend, type LayoutView } from '@openatelier/contracts-backend'

type ViewBackend = Pick<Backend, typeof methods.lastView>

export class LastView {
  private backend?: ViewBackend
  private waiting?: LayoutView
  private timer?: ReturnType<typeof setTimeout>
  private generation = 0

  /** @returns The saved view, or null to start on the primary canvas. */
  async read(backend: ViewBackend): Promise<LayoutView | null> {
    try { return parseLayoutView(await backend[methods.lastView]()) } catch { return null }
  }

  resume(backend: ViewBackend) {
    this.backend = backend
    if (!this.timer) void this.flush()
  }

  suspend() { this.backend = undefined }

  /** Wait until the user has been still for a second. */
  remember(view: LayoutView) {
    this.generation++
    this.waiting = view
    clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.flush(), 1000)
  }

  /** A view failure must never block a data save or undo a later window position. */
  async flush() {
    clearTimeout(this.timer)
    this.timer = undefined
    const view = this.waiting
    if (!view || !this.backend) return
    const generation = this.generation
    this.waiting = undefined
    try { await this.backend[methods.lastView](view) } catch {
      if (generation === this.generation) this.waiting = view
    }
  }
}
