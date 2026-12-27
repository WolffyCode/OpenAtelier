/** The messages that wait for an agent, which the daemon alone keeps and hands over. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { InstanceId, NativeRef } from '@openatelier/agent-contracts/host'
import type { MessageId, Promotion, QueuedMessage, QueueSender, SessionState } from '@openatelier/agent-contracts/public'
import type { Runtime } from '@openatelier/paseo-runtime'
import { supplierPlugin } from '@openatelier/paseo-runtime/supplier-names'
import type { PaseoAgent } from './agent.ts'
import type { AgentSnapshot, PaseoClient as Client, QueuedItem } from './client.ts'
import { delivered, ProviderFailure } from './failure.ts'
import { type Guard, valueOf, withLease } from './leases.ts'
import { messageOf } from './message.ts'
import { noQueuedMove, queuedMoves, seatOf } from './moves.ts'
import { requireOwnAgent } from './sessions.ts'

/** What a conversation shows of its queue. */
export type QueueState = Pick<SessionState, 'queue' | 'queueHeld' | 'queueSetupTimedOut' | 'isQueueStale'>

/** What an agent's daemon tells another one of it, as the rows of a conversation call it. */
const events = { finished: 'finished', errored: 'errored', 'permission-required': 'needs-user', closed: 'closed' } as const

function senderOf({ sender }: QueuedItem, serverId: string): QueueSender | undefined {
  switch (sender.kind) {
    case 'user':
      return undefined
    case 'change_request_update':
      return { kind: 'change-request', url: sender.url }
    case 'agent_message':
    case 'agent_notification': {
      const event = sender.kind === 'agent_message' ? 'message' : events[sender.event]
      const local = sender.serverId === undefined || sender.serverId === serverId
      return { kind: 'agent', event, title: sender.title?.trim() || sender.agentId, ...(local ? { sender: sender.agentId } : {}) }
    }
  }
}

/** The queue of each agent. */
export class PaseoQueue {
  /** @param runtime Shared private daemon.
   * @param instance Installation that owns the agents.
   * @param agent The agent served.
   * @param agents The agents of the daemon, any of which a message may take a Session to.
   */
  constructor(
    private readonly runtime: Runtime<Client>, private readonly instance: InstanceId,
    private readonly agent: PaseoAgent, private readonly agents: Iterable<PaseoAgent>,
  ) {}

  /** Follows a queue. The daemon's client reads it again by itself when that failed.
   * @param guard The reader's connection.
   * @param agentId Followed agent.
   * @param changed Told of each change, also that a read failed.
   * @returns Reads it as it is known now, and ends it.
   */
  watch(
    guard: Guard<Client>, agentId: string, changed: () => void,
  ): { readonly read: () => Promise<QueueState>; readonly leave: () => void } {
    const store = guard.use(client => client.agentQueue(agentId))
    const leave = store.subscribe(changed)
    const read = async (): Promise<QueueState> => {
      const { data, status } = store.getSnapshot()
      if (data === null) return status === 'error' ? { isQueueStale: true } : {}
      const isMoving = data.items.some(({ providerSwitch }) => providerSwitch !== undefined)
      const metadata = isMoving ? (await guard.run(client => client.fetchAgent(agentId))).take()?.agent.metadata : undefined
      const queue = data.items.map(item => this.shown(item, metadata, guard.lease.serverId))
      const queueHeld = data.meta.held && queue.length > 0
      const setup = queueHeld && (await guard.run(client => client.invokePluginRpc(supplierPlugin, 'timeout', { agentId }))).take()
      const expired = typeof setup === 'object' && setup !== null && 'expired' in setup && setup.expired === true
      return { queue, queueHeld, ...expired && { queueSetupTimedOut: true }, isQueueStale: status === 'error' }
    }
    return { read, leave }
  }

  /** @param item A message as the daemon keeps it.
   * @param metadata The metadata of the agent it waits for.
   * @param serverId Server whose native ids the directory resolves.
   * @returns It as the directory shows it.
   */
  private shown(item: QueuedItem, metadata: AgentSnapshot['metadata'], serverId: string): QueuedMessage {
    const { id, text, attachments = [], enqueuedAt, state, providerSwitch } = item
    const images = attachments.flatMap(attachment => attachment.type === 'uploaded_file' && attachment.role === 'image' ? [attachment] : [])
    const { typed, attachments: others } = messageOf({ text, images })
    const from = senderOf(item, serverId)
    for (const attachment of attachments) {
      if (attachment.type === 'uploaded_file' && attachment.role !== 'image'
        || attachment.type === 'forge_issue' || attachment.type === 'forge_change_request') others.push(attachment)
    }
    return {
      messageId: brandString<MessageId>(id), queuedAt: Date.parse(enqueuedAt),
      prompt: [...(typed === '' ? [] : [{ type: 'text' as const, text: typed }]), ...others],
      ...(state === 'dispatching' ? { isSending: true } : {}), ...(from === undefined ? {} : { from }),
      ...(providerSwitch === undefined ? {} : this.destination(id, providerSwitch, metadata)),
    }
  }

  private destination(
    id: string, { provider, model, modeId, thinkingOptionId }: NonNullable<QueuedItem['providerSwitch']>, metadata: AgentSnapshot['metadata'],
  ): Pick<QueuedMessage, 'to'> {
    const seat = seatOf(this.agents, provider)
    if (seat === undefined) return {}
    const kept = queuedMoves(metadata).get(id)
    return { to: {
      ...seat, ...(kept === undefined ? {} : { supplierId: kept.supplierId }), ...(model ? { modelId: model } : {}),
      ...(modeId ? { modeId } : {}), ...(thinkingOptionId ? { strengthId: thinkingOptionId } : {}),
    } }
  }

  /** @param native Agent the message waits for.
   * @param messageId The message.
   * @param signal Caller cancellation before it is asked for.
   * @returns It, once it waits no more.
   */
  withdraw(native: NativeRef, messageId: MessageId, signal: AbortSignal): Promise<QueuedMessage> {
    return this.change(native, signal, async (guard) => {
      const found = (await guard.run(client => client.fetchAgent(native.id))).take()
      const result = await guard.write(client => client.withdrawAgentQueueItem(native.id, messageId))
        .catch((error: unknown) => { throw delivered(error) })
      if (!result.withdrawn) throw new ProviderFailure('stale', `The message does not wait: ${result.reason}`)
      const message = this.shown(result.item, found?.agent.metadata, guard.lease.serverId)
      if (message.to !== undefined) await guard.write(client => client.setAgentMetadata(native.id, noQueuedMove(messageId)))
      return message
    })
  }

  /** @param native Agent the message waits for.
   * @param messageId The message.
   * @param how What it does to the turn that runs.
   * @param signal Caller cancellation before it is asked for.
   * @returns The messages the agent took at once.
   */
  promote(native: NativeRef, messageId: MessageId, how: Promotion, signal: AbortSignal): Promise<readonly MessageId[]> {
    return this.change(native, signal, async (guard) => {
      const result = await guard.write(client => client.promoteAgentQueueItem(native.id, messageId, how))
        .catch((error: unknown) => { throw delivered(error) })
      if (!result.promoted) throw new ProviderFailure('stale', `The message does not wait: ${result.reason}`)
      return (result.dispatchedIds ?? []).map(id => brandString<MessageId>(id))
    })
  }

  private change<T>(native: NativeRef, signal: AbortSignal, work: (guard: Guard<Client>) => Promise<T>): Promise<T> {
    requireOwnAgent(native, this.agent, this.instance)
    return withLease(this.runtime, signal, work, ({ outcome }) => valueOf(outcome))
  }
}
