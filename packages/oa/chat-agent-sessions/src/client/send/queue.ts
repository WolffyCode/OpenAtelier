/** Queue actions for one conversation. The subscription owns ordering and pause state. */
import type {
  ActiveTurnBehavior, AgentQueueItem, AgentQueuePromoteResult, AgentQueueWithdrawResult,
} from '@openatelier/backend-contract'

type Preference = ActiveTurnBehavior | 'queue'
type Command = 'edit' | 'cancel' | 'promote'

interface Queue {
  withdraw(agentId: string, messageId: string): Promise<AgentQueueWithdrawResult>
  promote(agentId: string, messageId: string, behavior: ActiveTurnBehavior): Promise<AgentQueuePromoteResult>
}

type ActionResult =
  | { kind: 'unavailable' }
  | { kind: 'refused'; reason: Extract<AgentQueueWithdrawResult | AgentQueuePromoteResult, { reason: string }>['reason'] }
  | { kind: 'cancelled' }
  | { kind: 'edit'; text: string; attachments: NonNullable<AgentQueueItem['attachments']>; providerSwitch: AgentQueueItem['providerSwitch'] }
  | { kind: 'promoted'; dispatchedIds: string[] | undefined }

/** In-flight actions disable only their own row. A new snapshot supersedes confirmed changes. */
export class QueueActions {
  private readonly pending = new Map<string, Command>()
  private readonly removed = new Set<string>()
  private readonly promoting = new Set<string>()
  private items: readonly AgentQueueItem[] = []
  private held = false

  /**
   * @param agentId - Conversation whose queue is being watched.
   * @param queue - Queue methods on the selected host.
   */
  constructor(private readonly agentId: string, private readonly queue: Queue) {}

  /**
   * @param snapshot - Latest successful queue read. Read failures leave the prior data intact.
   */
  update(snapshot: { readonly items: readonly AgentQueueItem[]; readonly held: boolean }): void {
    this.items = snapshot.items
    this.held = snapshot.held
    for (const id of this.removed) {
      if (!this.items.some(item => item.id === id)) this.removed.delete(id)
    }
    for (const id of this.promoting) {
      const row = this.items.find(item => item.id === id)
      if (!row || row.state === 'dispatching' || !this.held) this.promoting.delete(id)
    }
  }

  /**
   * @param delivered - Message ids present in the live timeline.
   * @returns Rows in dispatch order and whether to show the pause notice.
   */
  view(delivered: ReadonlySet<string>) {
    let landed = false
    const rows = []
    for (const item of this.items) {
      const command = this.pending.get(item.id)
      if (command === 'cancel' || this.removed.has(item.id)) continue
      const dispatching = item.state === 'dispatching' || command === 'promote' || this.promoting.has(item.id)
      if (dispatching && delivered.has(item.id)) {
        landed = true
        continue
      }
      rows.push({ item, dispatching, disabled: dispatching || command !== undefined, canEdit: item.sender.kind === 'user' })
    }
    return { rows, paused: this.held && rows.length > 0 && !landed }
  }

  /**
   * @param id - Id of a waiting message.
   * @param action - Withdraw for editing, cancel, or send now using the saved preference.
   * @returns Only a successful edit returns draft content. A promotion may omit dispatch ids or explicitly report none.
   * @throws The original request error after removing the provisional change.
   */
  async run(id: string, action: { kind: 'edit' | 'cancel' } | { kind: 'promote'; preference: Preference }): Promise<ActionResult> {
    const row = this.items.find(item => item.id === id)
    if (!row || row.state === 'dispatching' || this.pending.has(id) || this.removed.has(id) || this.promoting.has(id)) {
      return { kind: 'unavailable' }
    }
    if (action.kind === 'edit' && row.sender.kind !== 'user') return { kind: 'unavailable' }

    this.pending.set(id, action.kind)
    try {
      if (action.kind === 'promote') {
        const behavior = action.preference === 'interrupt' ? 'interrupt' : 'steer'
        const result = await this.queue.promote(this.agentId, id, behavior)
        if (!result.promoted) return { kind: 'refused', reason: result.reason }
        if (result.dispatchedIds === undefined && this.items.some(item => item.id === id && item.state === 'queued')) {
          this.promoting.add(id)
        }
        return { kind: 'promoted', dispatchedIds: result.dispatchedIds }
      }

      const result = await this.queue.withdraw(this.agentId, id)
      if (!result.withdrawn) return { kind: 'refused', reason: result.reason }
      if (this.items.some(item => item.id === id)) this.removed.add(id)
      if (action.kind === 'cancel') return { kind: 'cancelled' }
      const { text, attachments = [], providerSwitch } = result.item
      return { kind: 'edit', text, attachments, providerSwitch }
    } finally {
      this.pending.delete(id)
    }
  }
}
