import { BackendError } from '@openatelier/contracts-backend'
import { points, type Json } from '@openatelier/contracts-plugin'
import type { TabRecord } from '@openatelier/frontend-canvas'
import type { ChatTabCommands } from '@openatelier/frontend-plugin-kernel'

export interface OpenActions {
  available(point: string, tab: TabRecord): boolean
  dispatch(point: string, tab: TabRecord, input: Json): Promise<unknown>
  directory(agentId: string): Promise<string | undefined>
}

function invalid(): never { throw new BackendError('oa:error.invalid') }

/**
 * Recheck on click, including callbacks retained across a replacement or an asynchronous folder lookup.
 * A web page opens in the browser of the system unless a plugin takes it. Files and conversations need a plugin.
 */
export function chatActions(current: () => TabRecord, host: OpenActions): Pick<ChatTabCommands, 'openUrl' | 'openFile' | 'openAgent'> {
  function available(point: string) { return host.available(point, current()) }
  async function send(point: string, input: Record<string, Json>) {
    const tab = current()
    if (!tab.hostId || !host.available(point, tab)) throw new BackendError('oa:error.unavailable')
    await host.dispatch(point, tab, { hostId: tab.hostId, ...input })
  }
  async function openUrl(url: string) {
    if (typeof url !== 'string' || !/^https?:\/\//iu.test(url) || !URL.canParse(url)) invalid()
    if (available(points.openUrl)) return send(points.openUrl, { url })
    // The browser only allows this during the click itself. The desktop client hands a new window to the system's browser.
    window.open(url, '_blank', 'noopener')
  }
  async function openFile(path: string, line?: number) {
    if (!path || typeof path !== 'string' || /^(?:[a-z][a-z0-9+.-]*:|[/\\]{2})|[\x00-\x1f]/iu.test(path) ||
      (line !== undefined && (!Number.isSafeInteger(line) || line < 1))) invalid()
    const id = current().target?.agentId
    if (!id || !available(points.openFile)) throw new BackendError('oa:error.unavailable')
    const cwd = await host.directory(id)
    if (!cwd || current().target?.agentId !== id) throw new BackendError('oa:error.not-found')
    await send(points.openFile, { cwd, path, ...(line !== undefined && { line }) })
  }
  async function openAgent(agentId: string) {
    if (typeof agentId !== 'string' || !agentId || agentId.length > 512 || /[\x00-\x1f]/u.test(agentId)) invalid()
    await send(points.openAgent, { agentId })
  }
  return {
    openUrl,
    get openFile() { return current().target && available(points.openFile) ? openFile : undefined },
    get openAgent() { return available(points.openAgent) ? openAgent : undefined },
  }
}
