/** Claude Code Sessions in the private daemon: the directory's native view, empty creation and message delivery. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type {
  InstanceId, NativeFrame, NativeId, NativeRef, NativeSession, ProviderKey, Reservation,
} from '@openatelier/agent-contracts/host'
import type { CreateInput, MessageId, SendInput, SendReceipt, SessionEntry } from '@openatelier/agent-contracts/public'
import type { Lease, Runtime } from '@openatelier/paseo-runtime'
import type { ClaudeAccount } from './account.ts'
import { claudeCodeId, offeredModes, selectableModels } from './catalog.ts'
import type { AgentSnapshot, AgentsQuery, PaseoClient as Client, Snapshot } from './client.ts'
import { claude } from './discovery.ts'
import { ProviderFailure } from './failure.ts'
import { Guard, leases, type Stake, withLease } from './leases.ts'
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
/** A daemon change, or a finished account read that may withdraw or restore sending. */
type ViewChange = AgentUpdate | { readonly kind: 'account' }

/**
 * A message this provider started delivering to one agent. Until the daemon answers for it, no other message may go
 * to that agent: a delivery that failed in transit may still start its turn later, and a second message would then
 * replace it. The same message may be retried, and the daemon answers the retry from its receipt.
 */
interface DeliveryClaim {
  readonly messageId: MessageId
  /** Calls delivering it now. */
  attempts: number
  /** Sent, and no answer has said whether the daemon took it. */
  isUnsettled: boolean
  /** An answer or the agent's history showed the daemon took it. A later failure cannot undo that. */
  isConfirmed: boolean
  /** Another message is checking the agent's history for it, so every other message waits its turn. */
  isVerifying: boolean
}

/** What one delivery attempt established about its message. */
type Attempt = 'not-sent' | 'answered' | 'unsettled'

/** @param agent Daemon agent.
 * @param instance Installation that owns it.
 * @param canWrite False once the account is confirmed signed out, so the directory withdraws sending.
 * @returns The directory's native view, or undefined for agents this provider does not offer.
 */
export function nativeSession(agent: AgentSnapshot, instance: InstanceId, canWrite: boolean): NativeSession | undefined {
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
    actions: canWrite && reachable && recovery !== 'history-only' ? ['send'] : [],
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
  private readonly claims = new Map<string, DeliveryClaim>()

  /** @param runtime Shared private daemon.
   * @param instance Installation that owns the agents.
   * @param account The connection's account, shared with the catalog.
   */
  constructor(
    private readonly runtime: Runtime<Client>,
    private readonly instance: InstanceId,
    private readonly account: ClaudeAccount,
  ) {}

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
    try {
      return await withLease(this.runtime, signal, async (guard) => {
        const { entries } = (await guard.run(client => client.getProvidersSnapshot({ cwd: input.cwd }))).take()
        const snapshot = entries.find(entry => entry.provider === claude)
        const options = creationOptions(snapshot, input)
        await this.requireAccount(guard)
        const opened = (await guard.run(client => client.openProject(input.cwd))).take()
        if (!opened.workspace) {
          const code = opened.errorCode === 'directory_not_found' ? 'invalid' : 'offline'
          throw new ProviderFailure(code, opened.error ?? 'The daemon did not open the directory')
        }
        const workspaceId = opened.workspace.id
        const { sent } = await this.write(guard, client => client.createAgent({
          provider: claude, cwd: input.cwd, workspaceId, ...options,
          // The same reservation always uses the same key, so a retry returns the same agent.
          idempotencyKey: `oa-create:${proposedId}`,
          metadata: { [sessionMetadataKey]: proposedId },
        }))
        let agent: AgentSnapshot
        try {
          agent = await sent
        } catch (error) {
          throw delivered(error)
        }
        // The agent exists whatever happened meanwhile. Whether it may be written to is today's answer, not the
        // answer of the connection or account the request started on.
        const session = nativeSession(agent, this.instance, this.canWrite(guard))
        if (session?.claimedId !== proposedId) {
          throw new ProviderFailure('conflict', 'The created agent does not carry the reserved Session id')
        }
        return session
      })
    } catch (error) {
      throw translate(error)
    }
  }

  /** Delivers one prompt under the directory's message id. The daemon's receipt for that id makes a retry safe.
   * Every await resumes through the request's guard: the connection is current, and the claim the call relies on (the
   * held message while it is checked, then its own) is still the agent's.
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
    // Decided before any await, so no other message to this agent can pass the checks below meanwhile.
    const held = this.claims.get(native.id)
    const isOtherMessage = held !== undefined && held.messageId !== messageId
    if (isOtherMessage && (held.attempts > 0 || held.isVerifying)) {
      throw new ProviderFailure('busy', 'Another message to this agent is being delivered')
    }
    // Either another message's claim is checked first, or this message holds the claim now.
    let start: { readonly verifying: DeliveryClaim } | { readonly claim: DeliveryClaim }
    if (isOtherMessage) {
      held.isVerifying = true
      start = { verifying: held }
    } else {
      const own = held ?? { messageId, attempts: 0, isUnsettled: false, isConfirmed: false, isVerifying: false }
      own.attempts++
      this.claims.set(native.id, own)
      start = { claim: own }
    }
    let claim = 'claim' in start ? start.claim : undefined
    // Set inside the request, read after it: a record keeps the compiler from fixing it at its first value.
    const progress: { attempt: Attempt } = { attempt: 'not-sent' }
    try {
      return await withLease(this.runtime, signal, async (guard) => {
        const owned = 'verifying' in start ? await this.handOver(guard, native.id, start.verifying, messageId) : start.claim
        // No other message can take a claim while a call is delivering under it (handOver needs no attempt in
        // flight, settle frees only an idle claim), so from here the guard only has the connection to check.
        claim = owned
        const found = (await guard.run(client => client.fetchAgent(native.id))).take()
        if (!found) {
          throw new ProviderFailure('not-found', 'The daemon has no such agent')
        }
        await this.requireAccount(guard)
        const { status, pendingPermissions } = found.agent
        const isBusy = status === 'running' || status === 'initializing' || pendingPermissions.length > 0
        // Paseo would interrupt or queue a busy agent, and neither is a plain send. A retry of the message that
        // started the current turn goes through: the daemon answers it from its receipt without interrupting.
        if (isBusy && !(await guard.run(client => startedLatestTurn(client, native.id, messageId))).take()) {
          throw new ProviderFailure('busy', 'The agent is working on another turn')
        }
        const text = input.prompt.map(block => block.text).join('\n\n')
        const { sent } = await this.write(guard, (client) => {
          progress.attempt = 'unsettled'
          return client.sendAgentMessage(native.id, text, { messageId, activeTurnBehavior: 'interrupt' })
        })
        // Once handed over, its outcome is recorded whatever happened meanwhile.
        try {
          await sent
        } catch (error) {
          const failure = delivered(error)
          // Only a conflict proves the daemon answered for this id. Anything else may still start the turn.
          if (failure instanceof ProviderFailure && failure.code === 'conflict') {
            progress.attempt = 'answered'
          }
          throw failure
        }
        progress.attempt = 'answered'
        return { operationId: input.operationId, messageId, status: 'accepted' }
      })
    } catch (error) {
      throw translate(error)
    } finally {
      if ('verifying' in start) {
        start.verifying.isVerifying = false
      }
      if (claim) {
        this.settle(native.id, claim, progress.attempt)
      }
    }
  }

  /** The held message counts as delivered only once the agent's newest turn shows it. Only then is the agent claimed
   * for the new message, and only if the held claim is still the agent's when the history comes back: meanwhile the
   * held message's own retry may have settled it and a third message claimed the agent. The turn the held message
   * started still refuses the new message while it runs.
   * @param guard The new message's delivery.
   * @param agentId Agent the held message went to.
   * @param held Claim of the held message.
   * @param messageId New message.
   * @returns The new message's claim.
   */
  private async handOver(guard: Guard<Client>, agentId: string, held: DeliveryClaim, messageId: MessageId): Promise<DeliveryClaim> {
    const release = guard.hold(this.owns(agentId, held))
    // The last owner check, in take, and the takeover run together, with nothing awaited in between.
    const isDelivered = (await guard.run(client => startedLatestTurn(client, agentId, held.messageId))).take()
    release()
    if (!isDelivered) {
      throw new ProviderFailure('busy', 'An earlier message to this agent has no confirmed outcome')
    }
    // Its own retry may still be in flight. Its outcome settles the held message, and this one waits for that.
    if (held.attempts > 0) {
      throw new ProviderFailure('busy', 'Another message to this agent is being delivered')
    }
    const claim = { messageId, attempts: 1, isUnsettled: false, isConfirmed: false, isVerifying: false }
    this.claims.set(agentId, claim)
    return claim
  }

  /** @param agentId Agent a delivery relies on.
   * @param claim The claim it relies on.
   * @returns A stake that holds while that claim is still the agent's, the one owner token per agent.
   */
  private owns(agentId: string, claim: DeliveryClaim): Stake {
    return {
      isHeld: () => this.claims.get(agentId) === claim,
      failure: () => new ProviderFailure('busy', 'Another message to this agent took it over'),
    }
  }

  /** A write never goes out for an account the catalog shows signed out, and waits while the account is checked.
   * @param guard The writing request.
   */
  private async requireAccount(guard: Guard<Client>): Promise<void> {
    const { login } = (await this.account.read(guard)).take()
    if (login === 'required') {
      throw new ProviderFailure('login-required', 'Claude Code is signed out')
    }
  }

  /** The write goes out in the same synchronous run as the check that the account read it relies on is still the
   * account's, so a refresh started meanwhile is joined first. Every failure here comes before the daemon is given
   * anything; the caller interprets the failure of what was sent.
   * @param guard The writing request.
   * @param call Starts the write on the client.
   * @returns The write, already sent.
   */
  private async write<T>(guard: Guard<Client>, call: (client: Client) => Promise<T>): Promise<{ readonly sent: Promise<T> }> {
    for (;;) {
      const read = (await this.account.read(guard)).take()
      if (read.login === 'required') {
        throw new ProviderFailure('login-required', 'Claude Code is signed out')
      }
      if (this.account.isCurrent(read)) {
        const sent = guard.use(call)
        // Awaited by the caller. Marking it handled keeps an early rejection from being reported before that.
        sent.catch(() => {})
        return { sent }
      }
    }
  }

  /** @param guard The request that created an agent.
   * @returns Whether its Session may be written to now: its connection is still current and its account not signed out.
   */
  private canWrite(guard: Guard<Client>): boolean {
    return !guard.lease.lost.aborted && this.account.known(guard.lease.generation) !== 'required'
  }

  /** @param agentId Agent the claim holds.
   * @param claim This call's claim.
   * @param attempt What this call established.
   */
  private settle(agentId: string, claim: DeliveryClaim, attempt: Attempt): void {
    claim.attempts--
    // An outcome only moves forward: once confirmed, a failure that arrives later changes nothing.
    if (attempt === 'answered') {
      claim.isConfirmed = true
    }
    claim.isUnsettled = !claim.isConfirmed && (claim.isUnsettled || attempt === 'unsettled')
    const isFree = claim.attempts === 0 && !claim.isUnsettled
    if (isFree && this.claims.get(agentId) === claim) {
      this.claims.delete(agentId)
    }
  }

  private async *observe(lease: Lease<Client>, scope: AbortSignal): AsyncGenerator<NativeFrame> {
    const { generation } = lease
    const guard = new Guard(lease, scope)
    // Every frame is checked in the same synchronous run that yields it.
    const publish = (frame: NativeFrame) => {
      guard.check()
      return frame
    }
    const changes = new UpdateBuffer<ViewChange>()
    let subscription: ReturnType<Client['observeAgents']> | undefined
    let stop = () => {}
    const unwatch = this.account.watch(() => { changes.push({ kind: 'account' }) })
    // A reader parked on a frame may never resume, so the listener goes as soon as the scope ends.
    scope.addEventListener('abort', unwatch, { once: true })
    const ref = (id: string): NativeRef => ({ provider: paseoProvider, instance: this.instance, id: brandString<NativeId>(id) })
    const project = (agent: AgentSnapshot) => nativeSession(agent, this.instance, this.account.known(generation) !== 'required')
    // Later pages and buffered updates interleave, so an older copy of an agent must not replace a newer one.
    const agents = new Map<string, AgentSnapshot>()
    const isLatest = (agent: AgentSnapshot) => {
      const known = agents.get(agent.id)
      const isOlder = known !== undefined && Date.parse(agent.updatedAt) < Date.parse(known.updatedAt)
      if (!isOlder) {
        agents.set(agent.id, agent)
      }
      return !isOlder
    }
    try {
      subscription = guard.use(client => client.observeAgents({ ...query, signal: scope }))
      stop = subscription.subscribe({
        // The runtime turns off client reconnection and ends the lease on any disconnect, so one subscription
        // never takes a second snapshot here.
        snapshot: () => {},
        update: (message) => {
          if (message.type === 'agent_update') {
            changes.push(message.payload)
          }
        },
      })
      let page = await subscription.ready
      for (;;) {
        for (const { agent } of page.entries) {
          isLatest(agent)
        }
        if (!page.pageInfo.hasMore || !page.pageInfo.nextCursor) {
          break
        }
        const cursor = page.pageInfo.nextCursor
        page = (await guard.run(client => client.fetchAgents({ ...query, page: { limit: pageSize, cursor } }))).take()
      }
      const entries = [...agents.values()].map(project).filter(session => session !== undefined)
      yield publish({ kind: 'baseline', entries })
      for await (const change of changes.drain(scope)) {
        if (change.kind === 'account') {
          // Sending may have been withdrawn or restored for every agent.
          for (const session of [...agents.values()].map(project)) {
            if (session) {
              yield publish({ kind: 'upsert', entry: session })
            }
          }
          continue
        }
        if (change.kind === 'remove') {
          agents.delete(change.agentId)
          yield publish({ kind: 'remove', key: ref(change.agentId) })
          continue
        }
        if (!isLatest(change.agent)) {
          continue
        }
        const session = project(change.agent)
        yield publish(session ? { kind: 'upsert', entry: session } : { kind: 'remove', key: ref(change.agent.id) })
      }
    } catch (error) {
      if (!scope.aborted) {
        throw error
      }
    } finally {
      scope.removeEventListener('abort', unwatch)
      unwatch()
      stop()
      await subscription?.release()
    }
  }
}

/** @param error Failure of a write the daemon may already have taken.
 * @returns The failure, as an unknown outcome unless the daemon itself answered.
 */
function delivered(error: unknown): unknown {
  const failure = translate(error)
  if (failure instanceof ProviderFailure) {
    return failure
  }
  // A failure in transit, or after the connection was lost, does not show whether the daemon took the write.
  return new ProviderFailure('unknown-result', 'The daemon may have taken the request', { cause: error })
}

/** Selected options must be on offer now for this directory. Without a selection the daemon's default is used, and
 * creation fails when that default may not be offered (§5.1).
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
  const isOfferedModel = models.some(candidate => candidate.id === model)
  const isOfferedMode = modes.some(mode => mode.id === modeId)
  if (!model || !isOfferedModel || !modeId || !isOfferedMode) {
    throw new ProviderFailure('invalid', 'No selected or default model and mode is offered for this directory')
  }
  return { model, modeId }
}
