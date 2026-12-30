import { updateApis, type PluginStream, type UpdateState } from '@openatelier/contracts-backend'
import type { Json } from '@openatelier/contracts-plugin'
import type { Business } from '@openatelier/frontend-plugin-kernel'

/** The version that runs on the host of this page. The host is asked only while something shows it. */
export class SoftwareUpdate {
  private readonly api: Pick<Business, 'subscribe'>
  private readonly listeners = new Set<() => void>()
  private stream: PluginStream<Json> | undefined
  private state: UpdateState | undefined
  private isUnknown = false

  constructor(api: Pick<Business, 'subscribe'>) { this.api = api }

  /** The last known state, also while the host is away. */
  getSnapshot() { return this.state }
  /** Whether the host was asked in vain and nothing is known from before. */
  get isUnavailable() { return this.isUnknown && !this.state }

  subscribe(listener: () => void) {
    this.listeners.add(listener)
    this.resume()
    return () => {
      this.listeners.delete(listener)
      if (this.listeners.size) return
      const { stream } = this
      this.stream = undefined
      void stream?.release().catch(() => { this.isUnknown = true })
    }
  }

  /** Ask again after the connection came back. */
  resume() {
    if (this.stream || !this.listeners.size) return
    void this.follow()
  }

  private async follow() {
    let stream: PluginStream<Json> | undefined
    try {
      stream = this.api.subscribe(updateApis.state.id)
      this.stream = stream
      for await (const value of stream) {
        if (this.stream !== stream) return
        this.state = value as unknown as UpdateState
        this.isUnknown = false
        this.changed()
      }
    } catch {
      // The page says that the connection is gone. Here the version is merely unknown until it is back.
      this.isUnknown = true
      if (this.stream === stream) this.changed()
    } finally {
      if (this.stream === stream) this.stream = undefined
    }
  }

  private changed() { for (const listener of this.listeners) listener() }
}
