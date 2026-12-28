/** The socket belongs to the page. Only the current card observes a connection attempt. */
import { BackendError, publicError, type PublicError } from '@openatelier/contracts-backend'
import { connectBackend, type BackendConnection } from '@openatelier/frontend-backend-client'
import type { ChatModel } from '@openatelier/plugin-chat/model'

const delays = [500, 1500, 4000, 8000]
type Card = Pick<ChatModel, 'connect' | 'reportConnectionFailure' | 'refresh' | 'getSnapshot'>

/** A fresh negotiation replaces any outstanding attempt, never an established connection. */
export class PageConnection {
  private client: BackendConnection | undefined
  private card: Card | undefined
  private failure: PublicError | undefined
  private generation = 0
  private closed = false
  private retries = 0
  private retry?: ReturnType<typeof setTimeout>
  private catalog?: ReturnType<typeof setTimeout>

  /** @param card Active model, or undefined when the view is closed. */
  select(card?: Card) {
    clearTimeout(this.catalog)
    this.card = card
    if (!card || this.closed) return
    if (this.client) void this.attach(card, this.client)
    else if (this.failure) card.reportConnectionFailure(this.failure)
  }

  /** Reuse a live socket. A new handshake never replays a chat command. */
  reconnect() {
    if (this.closed) return
    this.retries = 0
    if (this.client) void this.card?.refresh()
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
      this.card?.reportConnectionFailure(this.failure)
      if (this.failure.code === 'oa:error.offline' || this.failure.code === 'oa:error.timeout') this.schedule()
      return
    }
    if (this.closed || generation !== this.generation || this.client) return client.close()
    this.failure = undefined
    this.client = client
    this.retries = 0
    client.ended.addEventListener('abort', () => {
      clearTimeout(this.catalog)
      this.client = undefined
      this.failure = publicError(new BackendError('oa:error.offline'))
      if (!this.closed) this.schedule()
    }, { once: true })
    if (this.card) await this.attach(this.card, client)
  }

  private schedule() {
    const delay = delays[this.retries++]
    if (delay !== undefined) this.retry = setTimeout(() => void this.open(connectBackend()), delay)
  }

  private async attach(card: Card, client: BackendConnection) {
    await card.connect(client.backend, client.ended)
    let index = 0
    const current = () => !this.closed && this.card === card && this.client === client
    const check = () => {
      if (!current()) return
      const state = card.getSnapshot()
      const delay = delays[index++]
      if (delay === undefined || state.target || state.error || !state.bootstrap?.providers.some(p => !p.available)) return
      this.catalog = setTimeout(async () => {
        if (!current() || card.getSnapshot().target) return
        await card.refresh()
        check()
      }, delay)
    }
    check()
  }

  /** Release transport resources without stopping the agent. */
  close() {
    this.closed = true
    this.select()
    clearTimeout(this.retry)
    this.client?.close()
  }
}
