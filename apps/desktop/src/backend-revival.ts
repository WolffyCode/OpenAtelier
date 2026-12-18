/**
 * Bringing the backend back after its process exits, or fails to start (OpenAtelier S16 三): no native dialog. Each
 * exit is written to the diagnostic report and the backend is started again, while the window says it is reconnecting
 * (or, on a first start, keeps its waiting page). The third exit within two minutes is the last one started again for:
 * the backend is left down, and the window turns to 「连不上后台」, where the user restarts it.
 */

import type { DesktopBackendState } from './backend-controller.ts'

/** The span the exits are counted over. */
export const REVIVAL_WINDOW_MS = 120_000
/** At this many exits within {@link REVIVAL_WINDOW_MS}, the backend is not started again. */
export const REVIVAL_LIMIT = 3
/**
 * How long after an exit the backend starts again: the controller publishes a failed start before it lets another
 * begin, and a window briefly offline is told so before it is back.
 */
export const REVIVAL_DELAY_MS = 1000

/** What reviving the backend takes from the application. */
export interface BackendRevivalOperations {
  /**
   * Start the backend again.
   * @returns Readiness; a start that fails rejects, and the failure comes back as another exit.
   */
  restart(): Promise<void>
  /** Write the diagnostic report for one exit. */
  record(failure: unknown): void
  /** @returns Whether the application is quitting or tearing the backend down itself: an exit then is expected. */
  isStopping(): boolean
}

/** Follows the backend's state, starting it again after an exit until it has exited too often. */
export class DesktopBackendRevival {
  private exits: number[] = []
  private isReady = false
  private pendingRestart: ReturnType<typeof setTimeout> | undefined
  private readonly readyWaiters = new Set<() => void>()

  /**
   * @param operations - Restarting the backend, writing reports, and whether the application is stopping.
   * @param now - The current time, in milliseconds.
   */
  constructor(private readonly operations: BackendRevivalOperations, private readonly now: () => number = Date.now) {}

  /** @param state - The backend's new state. */
  follow(state: DesktopBackendState): void {
    if (state.phase === 'ready') {
      this.isReady = true
      for (const resolve of this.readyWaiters) resolve()
      this.readyWaiters.clear()
      return
    }
    this.isReady = false
    if (state.phase === 'error') this.exited(state.failure)
  }

  /** @returns The backend's next readiness: at once while it is ready, never while it is left down. */
  whenReady(): Promise<void> {
    if (this.isReady) return Promise.resolve()
    return new Promise((resolve) => { this.readyWaiters.add(resolve) })
  }

  /** Stop a restart that has not begun; the application is going away. */
  dispose(): void {
    clearTimeout(this.pendingRestart)
    this.pendingRestart = undefined
  }

  private exited(failure: unknown): void {
    this.operations.record(failure)
    if (this.operations.isStopping()) return
    const now = this.now()
    this.exits = [...this.exits.filter(at => now - at < REVIVAL_WINDOW_MS), now]
    if (this.exits.length >= REVIVAL_LIMIT) {
      console.error(`dsh desktop: the backend exited ${String(REVIVAL_LIMIT)} times in ${String(REVIVAL_WINDOW_MS / 1000)} seconds; not starting it again`)
      return
    }
    clearTimeout(this.pendingRestart)
    this.pendingRestart = setTimeout(() => {
      this.pendingRestart = undefined
      if (this.operations.isStopping()) return
      this.operations.restart().catch((error: unknown) => {
        // A start that fails publishes its own error state, counted as the next exit; this only names it in the log.
        console.warn('dsh desktop: starting the backend again failed', error)
      })
    }, REVIVAL_DELAY_MS)
  }
}
