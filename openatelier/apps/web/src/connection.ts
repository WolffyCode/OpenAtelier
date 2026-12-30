/** The socket belongs to the page. All retained models share it. */
import { BackendError, methods, remoteError, type RemoteError, type ProviderSnapshot } from '@openatelier/contracts-backend'
import { connectBackend, type BackendConnection } from '@openatelier/frontend-backend-client'
import type { Business, ConnectionListener, PluginConnection, ProviderUpdate } from '@openatelier/frontend-plugin-kernel'

export const refreshPage = '已经换成新版，刷新网页后继续用'

const initialDelay = 1500
const maximumDelay = 30_000

export type PageApi = Pick<Business, 'invoke' | 'subscribe'>

/** The shell outlives a socket, and never calls on behalf of a plugin. */
export function pageApi(current: () => PageApi | undefined): PageApi {
  function active() {
    const api = current()
    if (!api) throw new BackendError('oa:error.offline')
    return api
  }
  return {
    async invoke(id, input) { return active().invoke(id, input) },
    subscribe(id, input) { return active().subscribe(id, input) },
  }
}

/** A fresh negotiation replaces any outstanding attempt, never an established connection. */
export class PageConnection implements PluginConnection {
  private client: BackendConnection | undefined
  private ready = false
  private check = 0
  private readonly listeners = new Set<ConnectionListener>()
  private failure: RemoteError | undefined
  private generation = 0
  private closed = false
  private delay = initialDelay
  private retry: ReturnType<typeof setTimeout> | undefined
  onConnection?: (client?: BackendConnection, failure?: RemoteError) => void | Promise<void | 'reload'>

  get online() { return this.ready }

  subscribe(listener: ConnectionListener) {
    if (this.closed || this.listeners.has(listener)) throw new Error('Inactive or duplicate listener')
    this.listeners.add(listener)
    if (this.ready || this.failure) void listener(this.ready, this.failure)
    return () => { this.listeners.delete(listener) }
  }

  private async publish() {
    await Promise.all([...this.listeners].map(listener => {
      if (this.listeners.has(listener)) return listener(this.ready, this.failure)
    }))
  }

  /** Reuse a live socket. A new handshake never replays a chat command. */
  reconnect() {
    if (this.closed || this.failure?.code === 'oa:page.reload') return
    this.cancelRetry()
    if (this.client) void this.authorize(this.client)
    else void this.open(connectBackend())
  }

  get retrying() { return this.retry !== undefined }

  /** Foreground and network events can shorten a wait, but cannot retry a refused login. */
  wake() {
    if (this.retrying) this.reconnect()
  }

  /** @param pending Current client negotiation, including the initial launch exchange.
   * @returns Completion of this attempt, independent of model synchronization.
   */
  async open(pending: Promise<BackendConnection>) {
    this.cancelRetry()
    const generation = ++this.generation
    let client: BackendConnection
    try {
      client = await pending
      client.ended.throwIfAborted()
    } catch (error) {
      if (this.closed || generation !== this.generation || this.client) return
      this.failed(error)
      return
    }
    if (this.closed || generation !== this.generation || this.client) return client.close()
    this.failure = undefined
    this.client = client
    client.ended.addEventListener('abort', () => {
      if (this.client !== client) return
      this.client = undefined
      this.ready = false
      if (!this.closed) this.failed(client.ended.reason)
    }, { once: true })
    await this.authorize(client)
  }

  /** A restored socket must learn which models are still enabled before it can create any observations. */
  private async authorize(client: BackendConnection) {
    const ticket = ++this.check
    const current = () => !this.closed && this.client === client && !client.ended.aborted && ticket === this.check
    try {
      const admission = this.onConnection?.(client)
      if (admission && await admission === 'reload') {
        if (!current()) return
        // Only the page can resume this build. Individual cards cannot reconnect it.
        this.failure = { name: 'Error', code: 'oa:page.reload', message: refreshPage }
        return this.publish()
      }
    } catch (error) {
      if (!current()) return
      this.failed(error)
      return
    }
    if (!current()) return
    this.delay = initialDelay
    if (this.ready) return
    this.ready = true
    this.failure = undefined
    await this.publish()
  }

  private cancelRetry() {
    clearTimeout(this.retry)
    this.retry = undefined
  }

  private failed(error: unknown) {
    this.cancelRetry()
    const failure = remoteError(error)
    this.ready = false
    this.failure = failure
    switch (failure.code) {
      case 'oa:error.offline':
      case 'oa:error.disconnected':
      case 'oa:error.timeout':
      case 'oa:error.unavailable':
        this.retry = setTimeout(() => this.reconnect(), this.delay)
        this.delay = Math.min(maximumDelay, this.delay * 2)
        break
      case 'oa:error.rejected':
      case 'oa:error.unauthorized':
      case 'oa:error.forbidden': {
        // A denial while loading the workspace also invalidates the live socket.
        const client = this.client
        this.client = undefined
        client?.close()
        break
      }
    }
    void this.publish()
    this.onConnection?.(undefined, failure)
  }

  /** Release transport resources without stopping the agent. */
  close() {
    this.closed = true
    this.ready = false
    this.listeners.clear()
    delete this.onConnection
    this.cancelRetry()
    this.client?.close()
  }
}

/** Share the one permitted event across models without handing a plugin the host event stream. */
export function watchProviders(client: BackendConnection, update: (value: ProviderUpdate) => void) {
  let closed = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let stream: ReturnType<BackendConnection['backend'][typeof methods.watchEvents]> | undefined
  function stop() {
    if (closed) return
    closed = true
    client.ended.removeEventListener('abort', stop)
    clearTimeout(timer)
    void stream?.release().catch(() => {})
  }
  async function follow() {
    const subscription = new AbortController()
    try {
      stream = client.backend[methods.watchEvents](['providers_snapshot_update'])
      for await (const item of stream) {
        if (closed) return
        if (item.kind === 'snapshot') {
          // Native events acknowledge the subscription without a directory. Read after that barrier,
          // sharing only the in-flight request for cards in this window on this connection.
          const reads = new Map<string | undefined, Promise<ProviderSnapshot>>()
          update({
            signal: AbortSignal.any([subscription.signal, client.ended]),
            snapshot(cwd, read) {
              let pending = reads.get(cwd)
              if (!pending) reads.set(cwd, pending = read())
              return pending
            },
          })
        }
        if (item.kind === 'update' && item.value.type === 'providers_snapshot_update') update(item.value.payload)
      }
    } catch {
      // Only the notification stream restarts. In-flight calls still own their replies.
    } finally { subscription.abort() }
    if (!closed) timer = setTimeout(follow, initialDelay)
  }
  if (!client.ended.aborted) {
    client.ended.addEventListener('abort', stop, { once: true })
    void follow()
  }
  return stop
}
