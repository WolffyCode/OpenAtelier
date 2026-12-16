/**
 * The window's link to the host it runs on, read off DSH's connection (G8). DSH never gives up: it retries with a
 * growing delay, at most about every ten seconds. `failed` is this window's own call (owner's S16): a start that has not
 * got through in {@link FAILED_AT_START_MS}, or a dropped link not back in {@link FAILED_AFTER_DROP_MS}; it keeps trying
 * and is `connected` again as soon as it gets through.
 * @module
 */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ConnectionHandle } from '@deepseek-ai/dsh-client-connection/client'
import type { HostLink, HostLinkState, HostLinkStatus } from '../contract.ts'

/** A start that has not got through this long counts as failed: the waiting page turns into the failed page. */
export const FAILED_AT_START_MS = 60_000

/** A dropped link that has not come back this long counts as failed: the notice becomes one that needs the user. */
export const FAILED_AFTER_DROP_MS = 120_000

/** What the link reads of DSH's connection. */
export type LinkConnection = Pick<ConnectionHandle, 'state' | 'reconnect'>

/** The link to the local host, following DSH's connection state. */
export class ConnectionHostLink implements HostLink {
  readonly status: HostObservable<HostLinkStatus>
  private current: HostLinkStatus
  private readonly listeners = new Set<() => void>()
  private hasConnected = false
  private failTimer: ReturnType<typeof setTimeout> | undefined
  private readonly release: () => void

  /** @param connection - DSH's connection of this window. */
  constructor(private readonly connection: LinkConnection) {
    this.current = { state: 'starting', since: Date.now() }
    this.status = {
      getSnapshot: () => this.current,
      subscribe: (listener) => {
        this.listeners.add(listener)
        return () => { this.listeners.delete(listener) }
      },
    }
    this.release = connection.state.subscribe(() => { this.follow() })
    this.follow()
  }

  reconnect(): void {
    this.connection.reconnect()
    if (this.current.state !== 'failed') return
    this.show(this.waitingState())
    this.startFailTimer()
  }

  /** Stop following the connection. */
  dispose(): void {
    this.release()
    this.stopFailTimer()
    this.listeners.clear()
  }

  private follow(): void {
    const state = this.connection.state.getSnapshot()
    if (state === 'connected') {
      this.hasConnected = true
      this.stopFailTimer()
      this.show('connected')
      return
    }
    // Offline is its own reason; the count towards failed starts again once the browser is back online.
    if (state === 'disconnected') {
      this.stopFailTimer()
      this.show('offline')
      return
    }
    // Before the first outcome, or connecting: a failed link stays failed until it gets through.
    if (this.current.state === 'failed') return
    this.show(this.waitingState())
    if (this.failTimer === undefined) this.startFailTimer()
  }

  private waitingState(): HostLinkState {
    return this.hasConnected ? 'reconnecting' : 'starting'
  }

  private startFailTimer(): void {
    this.stopFailTimer()
    const failAfterMs = this.hasConnected ? FAILED_AFTER_DROP_MS : FAILED_AT_START_MS
    this.failTimer = setTimeout(() => {
      this.failTimer = undefined
      this.show('failed')
    }, failAfterMs)
  }

  private stopFailTimer(): void {
    if (this.failTimer === undefined) return
    clearTimeout(this.failTimer)
    this.failTimer = undefined
  }

  private show(state: HostLinkState): void {
    if (this.current.state === state) return
    this.current = { state, since: Date.now() }
    for (const listener of [...this.listeners]) listener()
  }
}
