/** Claude Code Sessions in the private daemon: the directory's native view, empty creation and message delivery. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type {
  InstanceId, NativeFrame, NativeId, NativeRef, NativeSession, ProviderKey, Reservation,
} from '@openatelier/agent-contracts/host'
import type { CreateInput, MessageId, SendInput, SendReceipt, SessionEntry } from '@openatelier/agent-contracts/public'
import type { Lease, Runtime } from '@openatelier/paseo-runtime'
import { claudeCodeId, offeredModes, selectableModels } from './catalog.ts'
import type { AgentSnapshot, AgentsQuery, PaseoClient as Client, Snapshot } from './client.ts'
import { claude } from './discovery.ts'
import { ProviderFailure } from './failure.ts'
import { leases } from './leases.ts'
import { UpdateBuffer } from './update-buffer.ts'

/** Registration key of the aggregate Paseo provider. */
export const paseoProvider = brandString<ProviderKey>('paseo')
/** Agent metadata that ties a daemon agent to the Session id reserved by the directory. */
export const sessionMetadataKey = 'oa.sessionId'
const pageSize = 200
const query: AgentsQuery = { filter: { includeArchived: true }, page: { limit: pageSize } }
// The daemon's request receipts report these outcomes by message (message-receipts, creation).
const keyConflict = 'agent_request_key_conflict'
const outcomeUnknown = 'agent_request_outcome_unknown'
const statuses: Record<AgentSnapshot['status'], SessionEntry['status']> = {
  initializing: 'running', idle: 'idle', running: 'running', error: 'error', closed: 'closed',
}

type AgentUpdate = Extract<Parameters<Parameters<ReturnType<Client['observeAgents']>['subscribe']>[0]['update']>[0], { type: 'agent_update' }>['payload']

/** @param agent Daemon agent.
 * @param instance Installation that owns it.
 * @returns The directory's native view, or undefined for agents this provider does not offer.
 */
export function nativeSession(agent: AgentSnapshot, instance: InstanceId): NativeSession | undefined {
  if (agent.provider !== claude || agent.internal || agent.background) {
    return undefined
  }
  const claimed = agent.metadata?.[sessionMetadataKey]
  const isClosed = agent.status === 'closed'
  const needsInput = agent.pendingPermissions.length > 0
  const reachable = agent.providerUnavailable !== true
  let recovery: SessionEntry['recovery'] = 'ready'
  if (isClosed) {
    recovery = agent.persistence ? 'requires-resume' : 'history-only'
  }
  return {
    native: { provider: paseoProvider, instance, id: brandString<NativeId>(agent.id) },
    ...(typeof claimed === 'string' ? { claimedId: brandString<OaSessionId>(claimed) } : {}),
    agentId: claudeCodeId,
    title: agent.title ?? '',
    cwd: agent.cwd,
    updatedAt: Date.parse(agent.updatedAt),
    archived: Boolean(agent.archivedAt),
    unread: agent.requiresAttention === true,
    reachable,
    status: needsInput ? 'needs-input' : statuses[agent.status],
    ...(agent.model ? { modelId: agent.model } : {}),
    ...(agent.currentModeId ? { modeId: agent.currentModeId } : {}),
    recovery,
    actions: reachable && recovery !== 'history-only' ? ['send'] : [],
  }
}

/** @param error Failure from a daemon request.
 * @returns The failure with a public category where the daemon states one.
 */
function translate(error: unknown): unknown {
  if (!(error instanceof Error) || error instanceof ProviderFailure) {
    return error
  }
  if (error.message === keyConflict) {
    return new ProviderFailure('conflict', 'The daemon holds a different request under this key', { cause: error })
  }
  if (error.message === outcomeUnknown) {
    return new ProviderFailure('unknown-result', 'The daemon cannot confirm the earlier request', { cause: error })
  }
  return error
}

/** @param client Connected daemon.
 * @param agentId Busy agent.
 * @param messageId Message being delivered.
 * @returns Whether that message is in the agent's newest turn, so the agent is busy with it.
 */
async function startedLatestTurn(client: Client, agentId: string, messageId: MessageId): Promise<boolean> {
  const turn = await client.fetchAgentTimeline(agentId, { direction: 'tail', limit: 1, wholeTurns: true })
  return turn.entries.some(({ item }) => item.type === 'user_message'
    && (item.messageId === messageId || item.clientMessageId === messageId))
}

/** Creation, delivery and the Session view for one installation's daemon. */
export class ClaudeSessions {
  constructor(private readonly runtime: Runtime<Client>, private readonly instance: InstanceId) {}

  /** @param signal Ends the stream.
   * @yields A baseline per connection generation, then upserts and removals.
   */
  async *follow(signal: AbortSignal): AsyncGenerator<NativeFrame> {
    for await (const lease of leases(this.runtime, signal)) {
      // While the daemon is unavailable the directory keeps the last summary.
      if (!lease) {
        continue
      }
      yield* this.observe(lease, AbortSignal.any([signal, lease.lost]))
    }
  }

  /** Creates an empty agent. No prompt or title is sent, so the first message names it.
   * @param request Directory reservation with the proposed Session id.
   * @param signal Caller cancellation before the daemon is asked.
   * @returns The created Session, claiming the proposed id.
   */
  async create(request: Reservation, signal: AbortSignal): Promise<NativeSession> {
    const { input, proposedId } = request
    const lease = await this.runtime.acquire(signal)
    try {
      const { client } = lease
      const snapshot = (await client.getProvidersSnapshot({ cwd: input.cwd })).entries.find(entry => entry.provider === claude)
      const options = creationOptions(snapshot, input)
      const opened = await client.openProject(input.cwd)
      if (!opened.workspace) {
        const code = opened.errorCode === 'directory_not_found' ? 'invalid' : 'offline'
        throw new ProviderFailure(code, opened.error ?? 'The daemon did not open the directory')
      }
      signal.throwIfAborted()
      const agent = await client.createAgent({
        provider: claude, cwd: input.cwd, workspaceId: opened.workspace.id, ...options,
        // The same reservation always uses the same key, so a retry returns the same agent.
        idempotencyKey: `oa-create:${proposedId}`,
        metadata: { [sessionMetadataKey]: proposedId },
      })
      const session = nativeSession(agent, this.instance)
      if (session?.claimedId !== proposedId) {
        throw new ProviderFailure('conflict', 'The created agent does not carry the reserved Session id')
      }
      return session
    } catch (error) {
      throw translate(error)
    } finally {
      lease.release()
    }
  }

  /** Delivers one prompt under the directory's message id. The daemon's receipt for that id makes a retry safe.
   * @param native Bound agent.
   * @param input Prompt and operation.
   * @param messageId Delivery key, reused on every retry.
   * @param signal Caller cancellation before delivery starts.
   * @returns The accepted receipt.
   */
  async send(native: NativeRef, input: SendInput, messageId: MessageId, signal: AbortSignal): Promise<SendReceipt> {
    if (native.provider !== paseoProvider || native.instance !== this.instance) {
      throw new ProviderFailure('not-found', 'The Session belongs to another installation')
    }
    const lease = await this.runtime.acquire(signal)
    try {
      const { client } = lease
      const current = await client.fetchAgent(native.id)
      if (!current) {
        throw new ProviderFailure('not-found', 'The daemon has no such agent')
      }
      const { status, pendingPermissions } = current.agent
      const isBusy = status === 'running' || status === 'initializing' || pendingPermissions.length > 0
      // Paseo would interrupt or queue a busy agent, and neither is a plain send. A retry of the message that
      // started the current turn goes through: the daemon answers it from its receipt without interrupting.
      if (isBusy && !(await startedLatestTurn(client, native.id, messageId))) {
        throw new ProviderFailure('busy', 'The agent is working on another turn')
      }
      signal.throwIfAborted()
      const text = input.prompt.map(block => block.text).join('\n\n')
      await client.sendAgentMessage(native.id, text, { messageId, activeTurnBehavior: 'interrupt' })
      return { operationId: input.operationId, messageId, status: 'accepted' }
    } catch (error) {
      throw translate(error)
    } finally {
      lease.release()
    }
  }

  private async *observe(lease: Lease<Client>, scope: AbortSignal): AsyncGenerator<NativeFrame> {
    const { client } = lease
    const updates = new UpdateBuffer<AgentUpdate>()
    let subscription: ReturnType<Client['observeAgents']> | undefined
    let stop = () => {}
    const ref = (id: string): NativeRef => ({ provider: paseoProvider, instance: this.instance, id: brandString<NativeId>(id) })
    // Later pages and buffered updates interleave, so an older copy of an agent must not replace a newer one.
    const latest = new Map<string, number>()
    const isLatest = (agent: AgentSnapshot) => {
      const updatedAt = Date.parse(agent.updatedAt)
      if (updatedAt < (latest.get(agent.id) ?? -Infinity)) {
        return false
      }
      latest.set(agent.id, updatedAt)
      return true
    }
    try {
      subscription = client.observeAgents({ ...query, signal: scope })
      stop = subscription.subscribe({
        // The runtime turns off client reconnection and ends the lease on any disconnect, so one subscription
        // never takes a second snapshot here.
        snapshot: () => {},
        update: (message) => {
          if (message.type === 'agent_update') {
            updates.push(message.payload)
          }
        },
      })
      let page = await subscription.ready
      const agents = new Map<string, AgentSnapshot>()
      for (;;) {
        for (const { agent } of page.entries) {
          if (isLatest(agent)) {
            agents.set(agent.id, agent)
          }
        }
        if (!page.pageInfo.hasMore || !page.pageInfo.nextCursor) {
          break
        }
        page = await client.fetchAgents({ ...query, page: { limit: pageSize, cursor: page.pageInfo.nextCursor } })
      }
      const entries = [...agents.values()].map(agent => nativeSession(agent, this.instance)).filter(session => session !== undefined)
      yield { kind: 'baseline', entries }
      for await (const update of updates.drain(scope)) {
        if (update.kind === 'remove') {
          latest.delete(update.agentId)
          yield { kind: 'remove', key: ref(update.agentId) }
          continue
        }
        if (!isLatest(update.agent)) {
          continue
        }
        const session = nativeSession(update.agent, this.instance)
        yield session ? { kind: 'upsert', entry: session } : { kind: 'remove', key: ref(update.agent.id) }
      }
    } catch (error) {
      if (!scope.aborted) {
        throw error
      }
    } finally {
      stop()
      await subscription?.release()
    }
  }
}

/** Selected options must be on offer now for this directory. Without a selection the daemon's default is used,
 * and creation fails when no default mode may be offered.
 * @param snapshot Claude's daemon entry for the directory.
 * @param input Requested options.
 * @returns Model and mode for the daemon.
 */
function creationOptions(snapshot: Snapshot | undefined, input: CreateInput) {
  if (!snapshot?.enabled) {
    throw new ProviderFailure('unsupported', 'Claude Code is disabled in the private daemon')
  }
  if (snapshot.status !== 'ready') {
    throw new ProviderFailure('offline', 'Claude Code is not ready for this directory')
  }
  const models = selectableModels(snapshot)
  const modes = offeredModes(snapshot)
  const model = input.modelId ?? models.find(candidate => candidate.isDefault)?.id
  const modeId = input.modeId ?? snapshot.defaultModeId ?? undefined
  const isKnownModel = model === undefined || models.some(candidate => candidate.id === model)
  const isOfferedMode = modes.some(mode => mode.id === modeId)
  if (!isKnownModel || !modeId || !isOfferedMode) {
    throw new ProviderFailure('invalid', 'The selected model or mode is not offered for this directory')
  }
  return { ...(model === undefined ? {} : { model }), modeId }
}
