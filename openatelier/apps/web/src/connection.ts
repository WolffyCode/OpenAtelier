/** The socket belongs to the page. All retained models share it. */
import { BackendError, remoteError, type RemoteError } from '@openatelier/contracts-backend'
import { connectBackend, type BackendConnection } from '@openatelier/frontend-backend-client'
import type { AttachedModel as Card, Business } from '@openatelier/frontend-plugin-kernel'

const delays = [500, 1500, 4000, 8000]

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
export class PageConnection {
  private client: BackendConnection | undefined
  private ready = false
  private check = 0
  private attached = new Set<Card>()
  private cards = new Set<Card>()
  private failure: RemoteError | undefined
  private generation = 0
  private closed = false
  private retries = 0
  private retry?: ReturnType<typeof setTimeout>
  onConnection?: (client?: BackendConnection, failure?: RemoteError) => void | Promise<void>

  /** Attach a distinct model once and release it when its last open tab leaves. */
  add(card: Card) {
    if (this.closed || this.cards.has(card)) throw new Error('Inactive or duplicate owner')
    this.cards.add(card)
    if (this.client && this.ready) void this.attach(card, this.client)
    else if (this.failure) card.reportConnectionFailure(this.failure)
    return () => {
      this.cards.delete(card)
      this.attached.delete(card)
    }
  }

  /** Reuse a live socket. A new handshake never replays a chat command. */
  reconnect() {
    if (this.closed) return
    this.retries = 0
    if (this.client) void this.authorize(this.client)
    else void this.open(connectBackend())
  }

  /** @param pending Current client negotiation, including the initial launch exchange.
   * @returns Completion of this attempt, independent of model synchronization.
   */
  async open(pending: Promise<BackendConnection>) {
    clearTimeout(this.retry)
    const generation = ++this.generation
    let client: BackendConnection
    try {
      client = await pending
      client.ended.throwIfAborted()
    } catch (error) {
      if (this.closed || generation !== this.generation || this.client) return
      this.failure = remoteError(error)
      for (const card of this.cards) card.reportConnectionFailure(this.failure)
      this.onConnection?.(undefined, this.failure)
      if (this.failure.code === 'oa:error.offline' || this.failure.code === 'oa:error.timeout') this.schedule()
      return
    }
    if (this.closed || generation !== this.generation || this.client) return client.close()
    this.failure = undefined
    this.client = client
    this.retries = 0
    client.ended.addEventListener('abort', () => {
      this.client = undefined
      this.ready = false
      this.attached.clear()
      this.failure = remoteError(client.ended.reason)
      if (!this.closed) {
        this.onConnection?.(undefined, this.failure)
        this.schedule()
      }
    }, { once: true })
    await this.authorize(client)
  }

  /** A restored socket must learn which models are still enabled before it can create any observations. */
  private async authorize(client: BackendConnection) {
    const ticket = ++this.check
    const current = () => !this.closed && this.client === client && !client.ended.aborted && ticket === this.check
    this.ready = false
    try {
      const admission = this.onConnection?.(client)
      if (admission) await admission
    } catch (error) {
      if (!current()) return
      this.failure = remoteError(error)
      for (const owner of this.cards) owner.reportConnectionFailure(this.failure)
      this.onConnection?.(undefined, this.failure)
      return
    }
    if (!current()) return
    this.ready = true
    this.failure = undefined
    const owners = [...this.cards]
    await Promise.all(owners.map(card => {
      if (!this.cards.has(card)) return
      if (!this.attached.has(card)) return this.attach(card, client)
    }))
  }

  private schedule() {
    // The page may have closed the connection when it heard of the loss.
    if (this.closed) return
    const delay = delays[this.retries++]
    if (delay !== undefined) this.retry = setTimeout(() => void this.open(connectBackend()), delay)
  }

  private attach(card: Card, client: BackendConnection) {
    this.attached.add(card)
    return card.connect(client.backend, client.ended)
  }

  /** Release transport resources without stopping the agent. */
  close() {
    this.closed = true
    this.cards.clear()
    this.attached.clear()
    delete this.onConnection
    clearTimeout(this.retry)
    this.client?.close()
  }
}
