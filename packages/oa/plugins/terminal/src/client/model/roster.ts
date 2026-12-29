import { terminalApis, type TerminalInfo } from '@openatelier/contracts-backend'
import type { Business } from '@openatelier/frontend-plugin-kernel'
import { canRetry, retryMs } from './retry.ts'

type Changes = ReturnType<Business['subscribe']>

/** The window's one subscription to the state of every terminal. */
export class Roster {
  private readonly api: Business
  private readonly changed: () => void
  private items: ReadonlyMap<string, TerminalInfo> | null = null
  private stream: Changes | undefined
  private retry: ReturnType<typeof setTimeout> | undefined
  private isDisposed = false

  constructor(api: Business, changed: () => void) {
    this.api = api
    this.changed = changed
  }

  /** False while nothing is known. A terminal that is not listed then may well be running. */
  get isKnown() { return this.items !== null }

  get(id: string) { return this.items?.get(id) }

  /** Subscribe unless the subscription is still there. */
  follow() {
    if (this.stream || this.isDisposed) return
    clearTimeout(this.retry)
    try {
      this.stream = this.api.subscribe(terminalApis.changes.id)
    } catch (error) {
      return this.followLater(error)
    }
    void this.read(this.stream)
  }

  private async read(stream: Changes) {
    let failure: unknown
    try {
      for await (const value of stream) {
        if (this.stream !== stream) return
        this.publish(value as TerminalInfo[] | null)
      }
    } catch (error) { failure = error }
    if (this.stream !== stream) return
    this.stream = undefined
    this.publish(null)
    this.followLater(failure)
  }

  private publish(items: TerminalInfo[] | null) {
    this.items = items && new Map(items.map(item => [item.id, item]))
    this.changed()
  }

  private followLater(error: unknown) {
    if (canRetry(error)) this.retry = setTimeout(() => this.follow(), retryMs)
  }

  dispose() {
    this.isDisposed = true
    clearTimeout(this.retry)
    const { stream } = this
    this.stream = undefined
    void stream?.release()
  }
}
