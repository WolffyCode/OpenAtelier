/** The socket belongs to the page. All retained models share it. */
import { BackendError, publicError, type PublicError } from '@openatelier/contracts-backend'
import { connectBackend, type BackendConnection } from '@openatelier/frontend-backend-client'
import type { ChatModel } from '@openatelier/plugin-chat/model'

const delays = [500, 1500, 4000, 8000]
type Card = Pick<ChatModel, 'connect' | 'reportConnectionFailure' | 'refresh' | 'refreshProviders' | 'getSnapshot'>

/** A fresh negotiation replaces any outstanding attempt, never an established connection. */
export class PageConnection {
  private client: BackendConnection | undefined
  private cards = new Set<Card>()
  private failure: PublicError | undefined
  private generation = 0
  private closed = false
  private retries = 0
  private retry?: ReturnType<typeof setTimeout>
  private readonly catalog = new Map<Card, ReturnType<typeof setTimeout>>()
  onConnection?: (client?: BackendConnection, failure?: PublicError) => void

  /** Attach a distinct model once and release it when its last open tab leaves. */
  add(card: Card) {
    if (this.closed || this.cards.has(card)) throw new Error('Inactive or duplicate owner')
    this.cards.add(card)
    if (this.client) void this.attach(card, this.client)
    else if (this.failure) card.reportConnectionFailure(this.failure)
    return () => {
      this.cards.delete(card)
      clearTimeout(this.catalog.get(card))
      this.catalog.delete(card)
    }
  }

  private cancelChecks() {
    for (const timer of this.catalog.values()) clearTimeout(timer)
    this.catalog.clear()
  }

  /** Reuse a live socket. A new handshake never replays a chat command. */
  reconnect() {
    if (this.closed) return
    this.retries = 0
    if (this.client) {
      this.onConnection?.(this.client)
      for (const card of this.cards) void card.refresh()
    }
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
      if (client.ended.aborted) throw new BackendError('oa:error.offline')
    } catch (error) {
      if (this.closed || generation !== this.generation || this.client) return
      this.failure = publicError(error)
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
      this.cancelChecks()
      this.client = undefined
      this.failure = publicError(new BackendError('oa:error.offline'))
      if (!this.closed) {
        this.onConnection?.(undefined, this.failure)
        this.schedule()
      }
    }, { once: true })
    const pendingCards = [...this.cards]
    this.onConnection?.(client)
    await Promise.all(pendingCards.filter(card => this.cards.has(card)).map(card => this.attach(card, client)))
  }

  private schedule() {
    const delay = delays[this.retries++]
    if (delay !== undefined) this.retry = setTimeout(() => void this.open(connectBackend()), delay)
  }

  private async attach(card: Card, client: BackendConnection) {
    await card.connect(client.backend, client.ended)
    let index = 0
    const current = () => !this.closed && this.cards.has(card) && this.client === client
    const check = () => {
      if (!current()) return
      const state = card.getSnapshot()
      const delay = delays[index++]
      const waiting = state.bootstrap?.providers.some(p => !p.available && (!state.target || p.id === state.provider))
      if (delay === undefined || state.error || !waiting) return
      this.catalog.set(card, setTimeout(async () => {
        if (!current()) return
        await card.refreshProviders()
        check()
      }, delay))
    }
    check()
  }

  /** Release transport resources without stopping the agent. */
  close() {
    this.closed = true
    this.cards.clear()
    this.cancelChecks()
    delete this.onConnection
    clearTimeout(this.retry)
    this.client?.close()
  }
}
