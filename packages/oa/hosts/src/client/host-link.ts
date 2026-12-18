/**
 * The window's link to the host it runs on, read off DSH's connection (G8). DSH never gives up: it retries with a
 * growing delay, at most about every ten seconds. `failed` is this window's own call (owner's S16): a start that has not
 * got through in {@link FAILED_AT_START_MS}, or a dropped link not back in {@link FAILED_AFTER_DROP_MS}; it keeps trying
 * and is `connected` again as soon as it gets through.
 * @module
 */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ConnectionHandle } from '@deepseek-ai/dsh-client-connection/client'
import { FAILED_AFTER_DROP_MS, FAILED_AT_START_MS, type HostLink, type HostLinkState, type HostLinkStatus } from '../contract.ts'

/** What the link reads of DSH's connection. */
export type LinkConnection = Pick<ConnectionHandle, 'state' | 'retry' | 'reconnect'>

/** The link to the local host, following DSH's connection state. */
export class ConnectionHostLink implements HostLink {
  readonly status: HostObservable<HostLinkStatus>
  private current: HostLinkStatus
  private readonly listeners = new Set<() => void>()
  private hasConnected = false
  private failTimer: ReturnType<typeof setTimeout> | undefined
  private readonly release: () => void

  /**
   * @param connection - DSH's connection of this window.
   * @param restart - restarting the backend, where the application can.
   */
  constructor(private readonly connection: LinkConnection, readonly restart?: () => void) {
    this.current = { state: 'starting', since: Date.now() }
    this.status = {
      getSnapshot: () => this.current,
      subscribe: (listener) => {
        this.listeners.add(listener)
        return () => { this.listeners.delete(listener) }
      },
    }
    const releaseState = connection.state.subscribe(() => { this.follow() })
    // Which attempt comes next is said while waiting (S16 三 「第 2 次 · 4 秒后再试」).
    const releaseRetry = connection.retry.subscribe(() => { this.follow() })
    this.release = () => {
      releaseState()
      releaseRetry()
    }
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
    // Before the first outcome, connecting, or the browser offline (S16 has no offline state: a local Host may still
    // answer): a failed link stays failed until it gets through.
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
    const current = this.current
    const isWaiting = state === 'starting' || state === 'reconnecting'
    const retry = isWaiting ? this.connection.retry.getSnapshot() : undefined
    const waited = current.state === 'starting' || current.state === 'reconnecting' ? current : undefined
    const isSameRetry = waited?.attempt === retry?.attempt && waited?.nextAt === retry?.nextAt
    if (current.state === state && isSameRetry) return
    // A new attempt scheduled while waiting is the same wait: it keeps when it began.
    const since = current.state === state ? current.since : Date.now()
    this.current = this.statusOf(state, since, retry)
    for (const listener of [...this.listeners]) listener()
  }

  private statusOf(state: HostLinkState, since: number, retry: { attempt: number; nextAt: number } | undefined): HostLinkStatus {
    if (state === 'failed') return { state, since, atStart: !this.hasConnected }
    if (state === 'connected') return { state, since }
    return retry === undefined ? { state, since } : { state, since, attempt: retry.attempt, nextAt: retry.nextAt }
  }
}
