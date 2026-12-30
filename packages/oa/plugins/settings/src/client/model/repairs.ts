import { publicError, type ManagementCatalog, type PluginManagement, type PluginStream } from '@openatelier/contracts-backend'
import { apiIds } from '@openatelier/contracts-plugin'

function explanation(error: unknown) {
  switch (publicError(error).code) {
    case 'oa:error.rejected': return '后台重启过，要管理插件，请重新打开 OpenAtelier'
    case 'oa:error.unauthorized': return '这个页面管理不了插件，请重新打开 OpenAtelier'
    case 'oa:error.offline': return '后台没连上，连上后再试'
    default: return '没有成功，请再试一次'
  }
}

/** Changes plugins without the plugin that manages them, which may be the one that failed. */
export class Repairs {
  private readonly management: PluginManagement
  private readonly listeners = new Set<() => void>()
  private feed: PluginStream<ManagementCatalog> | undefined
  private revision: number | undefined
  private isWorking = false
  private isEnded = false
  /** Why the last attempt failed, or why none is possible. */
  problem = ''

  private readonly stopHearing: () => void

  constructor(management: PluginManagement) {
    this.management = management
    // The next snapshot ends this.
    this.stopHearing = management.onInterrupted(() => {
      this.revision = undefined
      this.problem = '管理连接断开了，正在重新连接…'
      this.changed()
    })
  }

  get isReady() { return this.revision !== undefined && !this.isWorking }

  subscribe(listener: () => void) {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private changed() { for (const listener of this.listeners) listener() }

  async follow() {
    try {
      this.feed = this.management.changes()
      for await (const { revision } of this.feed) {
        if (this.isEnded) return
        if (this.revision === undefined) this.problem = ''
        this.revision = revision
        this.changed()
      }
    } catch (error) {
      if (this.isEnded) return
      this.revision = undefined
      this.problem = explanation(error)
      this.changed()
    }
  }

  /** @param event - The click that asked for it, while it is still being dispatched. The channel accepts nothing else. */
  enable(event: Event, id: string) { return this.apply(event, apiIds.enable, { id }) }

  /** Prefer one plugin at a point over every other that offers the same. */
  prefer(event: Event, slot: string, id: string) { return this.apply(event, apiIds.prefer, { slot, id }) }

  private async apply(event: Event, action: string, input: object) {
    if (!this.isReady) return
    this.problem = ''
    this.isWorking = true
    const pending = this.management.apply(event, action, input, this.revision!)
    this.changed()
    try {
      const { revision } = await pending
      this.revision = revision
    } catch (error) {
      this.problem = explanation(error)
    } finally {
      this.isWorking = false
      if (!this.isEnded) this.changed()
    }
  }

  dispose() {
    this.isEnded = true
    this.stopHearing()
    this.listeners.clear()
    // The channel reports its own loss to the page. Nothing here waits for it any more.
    void this.feed?.release().catch(() => {})
  }
}
