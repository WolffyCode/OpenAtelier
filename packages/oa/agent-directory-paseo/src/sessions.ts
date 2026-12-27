/** An agent's Sessions in the private daemon: the directory's native view, empty creation and message delivery. */
import { setTimeout as delay } from 'node:timers/promises'
import { isDeepStrictEqual } from 'node:util'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type {
  Carried, Delivery, InstanceId, Move, NativeFrame, NativeId, NativeRef, NativeSession, Reservation,
} from '@openatelier/agent-contracts/host'
import type {
  Capability, ConfigChange, CreateInput, Destination, FailureCode, MessageId, Reconciled, RewindInput, SendReceipt, SessionEntry,
  SupplierId, TurnFailureCode,
} from '@openatelier/agent-contracts/public'
import type { Lease, Runtime } from '@openatelier/paseo-runtime'
import { proseWithoutKeys } from '@openatelier/agent-directory/parsing'
import { isProviderOf, modelMetadataKey, placesMetadataKey, sessionMetadataKey, supplierMetadataKey } from '@openatelier/paseo-runtime/supplier-names'
import { getParentAddressFromLabels } from '@getpaseo/protocol/agent-labels'
import type { JsonValue } from '@getpaseo/protocol/agent-types'
import { type PaseoAgent, type PaseoSupplier, providerKey } from './agent.ts'
import { betweenTurns } from './catalog.ts'
import type { AgentSnapshot, AgentsQuery, ConversationText, PaseoClient as Client, ProviderSnapshot, TimelineQuery, TimelinePage } from './client.ts'
import { delivered, moveRefusal, ProviderFailure, translate } from './failure.ts'
import { forgeMark } from './forge.ts'
import { goalCommand, goalNoted, knowsMode, LostProcesses, modeSetNow, pauseGoal, startAnew, startsGoal } from './goals.ts'
import { importedAs, terminalChoices, textOfSession } from './history.ts'
import { Guard, leases, type Offer, offerFrom, outlet, scoped, type Stake, valueOf, withLease } from './leases.ts'
import { type Launch, launchMetadata } from './brought.ts'
import type { PaseoLaunches } from './launches.ts'
import { loadedProvider } from './loaded-provider.ts'
import { marked } from './marks.ts'
import { outgoing, textOf } from './message.ts'
import { changesOf, hasArrived, type Landing, noQueuedMove, queuedMove, queuedMoves, recordArrival } from './moves.ts'
import { defaultModeId, modeEntries, mostCautiousModeId, settled, startingIn, startingMode } from './modes.ts'
import { checkChange, type PaseoOptions } from './options.ts'
import { chosenIn, chosenModeId, planningOption } from './planning.ts'
import { newestFailure, systemErrorPrefix } from './rows.ts'
import { leftPrefix, officialSupplier, segmentsOf, supplierIdOf } from './standing.ts'
import { chosenModel, connectionOf, currentPlaces, hasOwnSignIn, isRemoved, keptProvider, ownProviderOf, placesOf, sharesSessions, supply } from './suppliers.ts'
import { UpdateBuffer } from './update-buffer.ts'

/** Agent metadata of a Session whose first message still has to take an earlier conversation along. */
const originKey = 'oa.origin'

/** Agent metadata that marks each turn the user stopped, which the daemon's history does not tell from a finished one. */
const stoppedTurnPrefix = 'oa.stoppedTurn.'

/** @param metadata The agent's metadata now.
 * @param turnId Turn the user stopped.
 * @returns The change of it that remembers the turn.
 */
export function stoppedTurn(metadata: AgentSnapshot['metadata'], turnId: string): Record<string, JsonValue> {
  return marked(metadata, stoppedTurnPrefix, turnId, true)
}

/** @param agent Daemon agent.
 * @returns The turns the user stopped.
 */
export function stoppedTurns(agent: AgentSnapshot | null): string[] {
  const keys = Object.keys(agent?.metadata ?? {})
  return keys.filter(key => key.startsWith(stoppedTurnPrefix)).map(key => key.slice(stoppedTurnPrefix.length))
}
const pageSize = 200
const query: AgentsQuery = { filter: { includeArchived: true }, page: { limit: pageSize } }
/** History stays readable in every state of a Session. */
const reads: readonly Capability[] = ['follow', 'earlier', 'search', 'follow-task', 'fork']
const writes: readonly Capability[] = ['send', 'cancel', 'respond', 'reconcile', 'queue']
/** Ways to put a message into a running turn. */
const midTurn: readonly Capability[] = ['steer', 'interrupt']
const statuses: Record<AgentSnapshot['status'], SessionEntry['status']> = {
  initializing: 'running', idle: 'idle', running: 'running', error: 'error', closed: 'closed',
}

type AgentUpdate = Extract<Parameters<Parameters<ReturnType<Client['observeAgents']>['subscribe']>[0]['update']>[0], { type: 'agent_update' }>['payload']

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

/** Refusals to go back that the daemon gives before anything is done, by its own words. */
const rewindRefusals: readonly (readonly [RegExp, FailureCode])[] = [
  [/^The message to rewind to is no longer in the conversation$/u, 'not-found'],
  [/^Cannot rewind to a message from a previous provider segment$/u, 'invalid'],
  // The files go back first, also when both do.
  [/^No file checkpoint found\b/u, 'invalid'],
  [/^Another (?:rewind|provider switch) of this conversation has not settled$/u, 'busy'],
  [/^Cannot rewind before the provider acknowledges the submitted prompt$/u, 'busy'],
  [/^Provider does not support rewinding\b/u, 'unsupported'],
]

/** Going back once leaves Claude Code with new ids for the messages it keeps, which the daemon's history does not learn. */
const lostTarget = /^Claude rewind target \S+ is not in the tracked conversation$/u

/** @param words Why the daemon did not go back.
 * @param scope What was to go back.
 * @returns What that means. Of any failure not known the daemon does not say whether part of it was done.
 */
function rewindFailure(words: string, scope: RewindInput['scope']): FailureCode {
  if (scope === 'conversation' && lostTarget.test(words)) {
    return 'unsupported'
  }
  return rewindRefusals.find(([pattern]) => pattern.test(words))?.[1] ?? 'unknown-result'
}

/** Failures that a new sign-in or another key mends; with an allowance used up it may be that of another account. */
const signInFailures: ReadonlySet<TurnFailureCode> = new Set(['login-required', 'key-refused', 'usage-limit'])

/** How long the words of a command that ended are waited for. */
const lastWordsMs = 1_000
const lastWordsPollMs = 100

/** How long an agent whose turn has ended is waited for. */
const settleMs = 2_000
const settlePollMs = 50

const newestTurn = { direction: 'tail', limit: 1, wholeTurns: true } as const

/** What one delivery attempt established about its message. */
type Attempt = 'not-sent' | 'answered' | 'unsettled'

/** @param error What the daemon refused with.
 * @returns Its words, which carry those of the agent's command.
 */
function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** @param agent Daemon agent.
 * @returns Whether a turn runs or waits for the user.
 */
export function isBusy({ status, pendingPermissions }: AgentSnapshot): boolean {
  return status === 'running' || status === 'initializing' || pendingPermissions.length > 0
}

/** @param definition The agent this provider serves.
 * @param agent Daemon agent.
 * @param instance Installation that owns it.
 * @param serverId The daemon it is of.
 * @returns The directory's native view, or undefined for agents this provider does not offer.
 */
export function nativeSession(
  definition: PaseoAgent, agent: AgentSnapshot, instance: InstanceId, serverId: string,
): NativeSession | undefined {
  if (!isProviderOf(definition.provider, agent.provider) || agent.internal || agent.background) {
    return undefined
  }
  // One that is not in its own mode yet claims no Session, so nothing offers it and nothing can be sent to it.
  const modeId = chosenModeId(definition, agent)
  const strengthId = agent.effectiveThinkingOptionId ?? agent.thinkingOptionId
  const { contextWindowUsedTokens: used, contextWindowMaxTokens: size } = agent.lastUsage ?? {}
  const capacity = size === undefined ? {} : { size }
  const claimed = startingMode(agent.metadata) === undefined ? agent.metadata?.[sessionMetadataKey] : undefined
  const isClosed = agent.status === 'closed'
  const needsInput = agent.pendingPermissions.length > 0
  const reachable = agent.providerUnavailable !== true
  const supplierId = supplierIdOf(agent)
  const isWithoutSupplier = isRemoved(definition, supplierId)
  let recovery: SessionEntry['recovery'] = 'ready'
  if (isClosed) {
    recovery = agent.persistence ? 'requires-resume' : 'history-only'
  }
  const archived = Boolean(agent.archivedAt)
  const unread = agent.requiresAttention === true
  // A Session goes on with a reachable provider while it can continue and was not put away.
  const canGoOn = reachable && !archived && recovery !== 'history-only'
  const now = isBusy(agent) ? midTurn : betweenTurns(definition)
  // Without its connection it takes nothing before it is given another one.
  const going: readonly Capability[] = isWithoutSupplier ? ['configure', 'move'] : ['configure', 'move', ...writes, ...now]
  // What an agent left running can be stopped whatever became of its connection.
  const tidying: readonly Capability[] = reachable && !archived ? ['stop-task', 'archive-task'] : []
  const parent = getParentAddressFromLabels(agent.labels, serverId)
  const isAwaiting = (agent.backgroundWork?.count ?? 0) > 0 || (agent.waitingOn ?? 0) > 0
  const managing: Capability[] = ['rename', archived ? 'unarchive' : 'archive', ...unread ? ['mark-read' as const] : []]
  return {
    native: { provider: providerKey(definition), instance, id: brandString<NativeId>(agent.id) },
    ...(typeof claimed === 'string' ? { claimedId: brandString<OaSessionId>(claimed) } : {}),
    // One of another daemon is not in this directory, though an agent here may have the same id.
    ...(parent?.serverId === serverId ? { nativeParent: brandString<NativeId>(parent.agentId) } : {}),
    ...(isAwaiting && !isBusy(agent) ? { isAwaiting: true } : {}),
    agentId: definition.id,
    title: agent.title ?? '',
    cwd: agent.cwd,
    updatedAt: Date.parse(agent.updatedAt),
    lastPromptAt: Date.parse(agent.lastUserMessageAt ?? agent.createdAt),
    archived,
    ...(agent.archivedAt ? { archivedAt: Date.parse(agent.archivedAt) } : {}),
    unread,
    reachable,
    status: needsInput ? 'needs-input' : statuses[agent.status],
    supplierId,
    segments: segmentsOf(definition, agent),
    ...(isWithoutSupplier ? { problem: 'supplier-removed' } : {}),
    ...(agent.model ? { modelId: agent.model } : {}),
    ...(modeId ? { modeId } : {}),
    ...(strengthId ? { strengthId } : {}),
    ...(used === undefined ? {} : { context: { used, ...capacity } }),
    recovery,
    actions: [...reads, ...canGoOn ? going : [], ...tidying, ...managing],
  }
}

/** @param input Choices of a new Session.
 * @param supplierId Connection it is created on.
 * @returns Those its agent only takes as it starts.
 */
function ownChoices(
  { directories = [], personaId, fallbackModelIds = [] }: CreateInput, supplierId: SupplierId,
): Omit<Launch, keyof Carried> {
  return {
    directories, ...(personaId === undefined ? {} : { personaId }),
    ...(fallbackModelIds.length === 0 ? {} : { fallback: { supplierId, modelIds: fallbackModelIds } }),
  }
}

/** @param agent The agent.
 * @param supplier Connection of a Session, or undefined for its own account.
 * @returns The metadata that remembers it, and where it keeps the Session.
 */
function supplierMetadata(agent: PaseoAgent, supplier: PaseoSupplier | undefined): Record<string, JsonValue> {
  const places = currentPlaces(agent, supplier)
  return { ...(supplier ? { [supplierMetadataKey]: supplier.id } : {}), ...(places ? { [placesMetadataKey]: { ...places } } : {}) }
}

/** @param text An earlier conversation.
 * @returns It as an attachment the agent reads before the message.
 */
function earlierConversation(text: string): ConversationText {
  return { type: 'text', mimeType: 'text/plain', contextKind: 'chat_history', title: 'Chat history', text }
}

/** @param agent Daemon agent.
 * @returns The Session it is claimed for.
 */
function sessionIdOf({ metadata }: AgentSnapshot): OaSessionId | undefined {
  const id = metadata?.[sessionMetadataKey]
  return typeof id === 'string' ? brandString<OaSessionId>(id) : undefined
}

/** @param client Connected daemon.
 * @param agentId Busy agent.
 * @param messageId Message being delivered.
 * @returns Whether that message is in the agent's newest turn, so the agent is busy with it.
 */
function startedLatestTurn(client: Client, agentId: string, messageId: MessageId): Promise<boolean> {
  return isInHistory(client, agentId, messageId, 1)
}

/** @param client Connected daemon.
 * @param agentId Agent asked about.
 * @param messageId Message sent to it.
 * @param rows How many of the newest rows to look through, completed to whole turns.
 * @returns Whether the agent took the message in one of them.
 */
async function isInHistory(client: Client, agentId: string, messageId: MessageId, rows: number): Promise<boolean> {
  const page = await client.fetchAgentTimeline(agentId, { ...newestTurn, limit: rows })
  return page.entries.some(({ item }) => item.type === 'user_message'
    && (item.messageId === messageId || item.clientMessageId === messageId))
}

/** @param error What kept a Session from being moved before the daemon was asked.
 * @returns The failure that says it is where it was.
 */
function notReady(error: unknown): ProviderFailure {
  const known: Partial<ProviderFailure> = error instanceof ProviderFailure ? error : {}
  const { reason = reasonOf(error), keyRisk } = known
  return new ProviderFailure('not-switched', 'The conversation was not ready to move', { cause: error, reason: proseWithoutKeys(reason), keyRisk })
}

/** A message without what it does to a turn. */
type Message = Omit<Delivery, 'whenBusy'>

/** What a Session runs with where it goes. */
interface MoveOptions {
  readonly model: string
  readonly modeId: string
  readonly thinkingOptionId?: string
  readonly providerOptions?: Record<string, string | boolean>
}

/** A move the daemon can be asked for. */
interface ReadyMove {
  /** The daemon's provider it goes to. */
  readonly provider: string
  readonly supplierId: SupplierId
  readonly options: MoveOptions
  /** The change of the agent's metadata once it moved. */
  readonly after: Record<string, JsonValue>
}

/** @param client Connected daemon.
 * @param agentId Agent that was to move.
 * @param provider The daemon's provider it was to go to.
 * @param messageId The message it was to go with.
 * @returns What came of a move the daemon reported as failed: it starts the first turn after the agent has moved.
 */
async function outcomeOfMove(client: Client, agentId: string, provider: string, messageId: MessageId): Promise<'stayed' | 'moved' | 'taken'> {
  const found = await client.fetchAgent(agentId)
  if (found?.agent.provider !== provider) {
    return 'stayed'
  }
  return await isInHistory(client, agentId, messageId, 1) ? 'taken' : 'moved'
}

/** @param native Session the directory routed here.
 * @param agent The agent this provider serves.
 * @param instance This provider's installation.
 */
export function requireOwnAgent(native: NativeRef, agent: PaseoAgent, instance: InstanceId): void {
  const foreign = foreignAgent(native, agent, instance)
  if (foreign) {
    throw foreign
  }
}

/** @param native A Session's native reference.
 * @param agent The agent this provider serves.
 * @param instance This provider's installation.
 * @returns The refusal for a Session of another agent or installation, or undefined for one of ours.
 */
export function foreignAgent(native: NativeRef, agent: PaseoAgent, instance: InstanceId): ProviderFailure | undefined {
  const isOwn = native.provider === providerKey(agent) && native.instance === instance
  return isOwn ? undefined : new ProviderFailure('not-found', 'The Session belongs to another installation')
}

/** The messages on their way, by agent. Shared by the providers of one daemon, since a message may take its Session from one to another. */
export type DeliveryClaims = Map<string, DeliveryClaim>

/** Creation, delivery and the Session view for one installation's daemon. */
export class PaseoSessions {
  /** Sessions made elsewhere that are being taken over. The daemon would take one over once for each request. */
  private readonly taking = new Set<string>()
  /** Agents left over from an earlier start that are being set to their mode. */
  private readonly settling = new Set<string>()
  private readonly processes = new LostProcesses()
  private readonly claims: DeliveryClaims

  /** @param runtime Shared private daemon.
   * @param instance Installation that owns the agents.
   * @param agent The agent served.
   * @param options The agent's own switches, checked before creation.
   * @param parts What the agent's process starts with, and the Host warning for a step that is not worth a failure.
   */
  constructor(
    private readonly runtime: Runtime<Client>,
    private readonly instance: InstanceId,
    private readonly agent: PaseoAgent,
    private readonly options: PaseoOptions,
    private readonly parts: {
      readonly launches: PaseoLaunches
      readonly report: (error: unknown) => void
      readonly claims: DeliveryClaims
      /** The agents of the daemon, from any of which a Session may come. */
      readonly agents: Iterable<PaseoAgent>
    },
  ) {
    this.claims = parts.claims
  }

  /** @param signal Ends the stream.
   * @returns A baseline per connection generation, then upserts and removals.
   */
  follow(signal: AbortSignal): AsyncIterableIterator<NativeFrame> {
    return outlet(this.frames(signal))
  }

  private async *frames(signal: AbortSignal): AsyncGenerator<Offer<NativeFrame>> {
    for await (const lease of leases(this.runtime, signal)) {
      // While the daemon is unavailable the directory keeps the last summary.
      if (!lease) {
        continue
      }
      const scope = AbortSignal.any([signal, lease.lost])
      yield* scoped(this.observe(lease, scope), scope)
    }
  }

  /** Creates an empty agent. No prompt or title is sent, so the first message names it.
   * @param request Directory reservation with the proposed Session id.
   * @param signal Caller cancellation before the daemon is asked.
   * @returns The created Session, claiming the proposed id.
   */
  create(request: Reservation, signal: AbortSignal): Promise<NativeSession> {
    const { input, proposedId, resources } = request
    const { origin } = resources
    const { earlier } = this.parts.launches
    return withLease(this.runtime, signal, async (guard) => {
      if (origin?.kind === 'import') {
        if (this.taking.has(origin.key)) {
          throw new ProviderFailure('busy', 'The Session is being taken over')
        }
        this.taking.add(origin.key)
        try {
          return { agent: await this.takeOver(guard, request, origin.key), serverId: guard.lease.serverId }
        } finally {
          this.taking.delete(origin.key)
        }
      }
      const snapshot = await loadedProvider(guard, this.agent, input.cwd)
      const { supplier, options } = creationOptions(this.agent, snapshot, input)
      const profile = input.profile && await this.options.profile(
        guard, input.profile, input.cwd, supplier?.id ?? officialSupplier, snapshot,
      )
      const provider = await this.storeFor(guard, supplier)
      await this.admit(guard, supplier, { provider, cwd: input.cwd, model: options.model })
      const config = input.config ?? []
      if (config.length > 0) {
        const switches = await this.options.switches(guard, input.cwd, options.model)
        config.forEach((change) => { checkChange(switches, change) })
      }
      const { planningModeId } = this.agent
      const isPlanningMode = ({ configId }: ConfigChange) => configId === planningOption && planningModeId !== undefined
      const isPlannedFirst = config.some(change => isPlanningMode(change) && change.value === true)
      const switched = config.filter(change => !isPlanningMode(change))
      const providerOptions = { ...profile?.options, ...Object.fromEntries(switched.map(({ configId, value }) => [configId, value])) }
      const text = origin && await textOfSession(guard, origin, this.instance)
      const workspaceId = await this.workspaceOf(guard, input.cwd)
      const modeId = isPlannedFirst && planningModeId !== undefined ? planningModeId : options.modeId
      const metadata = {
        ...chosenIn(this.agent, options.modeId),
        [sessionMetadataKey]: proposedId, ...supplierMetadata(this.agent, supplier),
        ...launchMetadata({ ...resources.carried, ...ownChoices(input, supplier?.id ?? officialSupplier) }),
        ...(origin ? { [originKey]: true } : {}),
      }
      await this.parts.launches.prepare(guard, { provider, metadata, model: options.model })
      if (text !== undefined) {
        await earlier.keep(proposedId, text)
      }
      const write = (client: Client) => client.createAgent({
        provider, cwd: input.cwd, workspaceId, ...options, modeId, ...(Object.keys(providerOptions).length > 0 ? { providerOptions } : {}),
        // The same reservation always uses the same key, so a retry returns the same agent.
        idempotencyKey: `oa-create:${proposedId}`, metadata,
      })
      let created: AgentSnapshot
      try {
        created = await guard.write(write)
      } catch (error) {
        throw delivered(error)
      }
      return { agent: created, serverId: guard.lease.serverId }
    }, ({ outcome }) => {
      if ('error' in outcome) {
        throw translate(outcome.error)
      }
      const { agent, serverId } = outcome.value
      const session = nativeSession(this.agent, agent, this.instance, serverId)
      if (session?.claimedId !== proposedId) {
        throw new ProviderFailure('conflict', 'The created agent does not carry the reserved Session id')
      }
      return session
    })
  }

  /** @param guard The request that is about to start a Session.
   * @param supplier Its connection, or undefined for the agent's own account.
   * @returns The daemon's provider it runs on, which the daemon has from now on.
   */
  private storeFor(guard: Guard<Client>, supplier: PaseoSupplier | undefined): Promise<string> {
    return keptProvider(guard, this.runtime, this.agent, supplier)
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
  send(native: NativeRef, input: Delivery, messageId: MessageId, signal: AbortSignal): Promise<SendReceipt> {
    const foreign = foreignAgent(native, this.agent, this.instance)
    if (foreign) {
      return Promise.reject(foreign)
    }
    return this.deliver(native, input, messageId, signal)
  }

  /** Has a message wait in the daemon's queue. The daemon keeps it from its answer on, and answers a retry the same. What the
   * message takes the Session to is only written down as a plan: until its turn comes the Session is where it was.
   * @param native Bound agent, of any provider when the message moves it here.
   * @param input Prompt and operation.
   * @param messageId Delivery key, reused on every retry.
   * @param signal Caller cancellation before delivery starts.
   * @param move Where the message takes the Session.
   * @returns The accepted receipt.
   */
  private enqueue(native: NativeRef, input: Message, messageId: MessageId, signal: AbortSignal, move: Move): Promise<SendReceipt> {
    return withLease(this.runtime, signal, guard => this.options.line.run(native.id, async () => {
      const found = (await guard.run(client => client.fetchAgent(native.id))).take()
      if (!found) {
        throw new ProviderFailure('not-found', 'The daemon has no such agent')
      }
      const { text, images, attachments } = outgoing(input.prompt, this.agent)
      const more = { ...(images.length === 0 ? {} : { images }), ...(attachments.length === 0 ? {} : { attachments }) }
      const going = await this.placeInQueue(guard, found.agent, move.to)
      const mark = forgeMark(found.agent.metadata, messageId, input.prompt)
      if (mark) await guard.write(client => client.setAgentMetadata(native.id, mark))
      this.options.handed.add(native.id, messageId)
      if (going === undefined) {
        try {
          await guard.write(client => client.sendAgentMessage(native.id, text, { messageId, activeTurnBehavior: 'queue', ...more }))
        } catch (error) {
          throw delivered(error)
        }
      } else {
        const { landing, options } = going
        await guard.write(client => client.setAgentMetadata(native.id, queuedMove(messageId, landing)))
        try {
          await guard.write(client => client.switchAgentProvider(native.id, {
            ...options, provider: landing.provider, text, messageId, activeTurnBehavior: 'queue', ...more,
          }))
        } catch (error) {
          const refusal = moveRefusal(error)
          if (refusal === undefined) throw delivered(error)
          await guard.write(client => client.setAgentMetadata(native.id, noQueuedMove(messageId)))
          throw new ProviderFailure('not-switched', 'The daemon did not have the message wait', { cause: error, reason: proseWithoutKeys(refusal) })
        }
      }
      const receipt: SendReceipt = { operationId: input.operationId, messageId, status: 'accepted', isQueued: true }
      return receipt
    }), ({ outcome }) => {
      if ('error' in outcome) {
        throw translate(outcome.error)
      }
      return outcome.value
    })
  }

  private async moveOptions(guard: Guard<Client>, agent: AgentSnapshot, to: Destination, snapshot: ProviderSnapshot | undefined) {
    const { supplier, options } = creationOptions(this.agent, snapshot, to)
    const profile = to.profile && await this.options.profile(guard, to.profile, agent.cwd, to.supplierId, snapshot)
    const providerOptions = profile?.options ?? {}
    if (!profile && to.config?.length) {
      const offered = await this.options.switches(guard, agent.cwd, options.model)
      for (const { configId, value } of to.config) {
        const option = offered.find(item => item.id === configId)
        if (!option) continue
        if (option.type === 'boolean' ? typeof value !== 'boolean' : !option.options.some(item => item.value === value)) continue
        if (configId === planningOption && this.agent.planningModeId !== undefined) {
          if (value === true) options.modeId = this.agent.planningModeId
        } else providerOptions[configId] = value
      }
    }
    return { supplier, options: { ...options, ...(providerOptions && Object.keys(providerOptions).length && { providerOptions }) } }
  }

  /** @param guard The delivering request.
   * @param agent Daemon agent as just read.
   * @param to Where a message that waits takes the Session.
   * @returns What to ask for, or undefined when the Session is there already. Messages for two connections never wait for one
   * provider of the daemon, which would not tell them apart.
   * @throws `not-switched` for all that keeps it from going there.
   */
  private async placeInQueue(
    guard: Guard<Client>, agent: AgentSnapshot, to: Destination,
  ): Promise<{ readonly landing: Landing; readonly options: MoveOptions } | undefined> {
    try {
      const { supplierId, modeId } = to
      if (isProviderOf(this.agent.provider, agent.provider) && supplierIdOf(agent) === supplierId) return undefined
      const snapshot = await loadedProvider(guard, this.agent, agent.cwd)
      const { supplier, options } = await this.moveOptions(guard, agent, to, snapshot)
      const shared = await this.storeFor(guard, supplier)
      const waiting = [...queuedMoves(agent.metadata).values()]
      const isTaken = (provider: string) => provider === agent.provider
        || waiting.some(other => other.provider === provider && other.supplierId !== supplierId)
      const provider = isTaken(shared) ? ownProviderOf(this.agent, supplier) : shared
      if (isTaken(provider)) {
        throw new ProviderFailure('conflict', 'The daemon has one provider for this connection and another one')
      }
      // One without its key is refused now rather than once its turn comes.
      await this.admit(guard, supplier, { provider, cwd: agent.cwd, model: options.model })
      return { landing: { provider, supplierId, modeId }, options }
    } catch (error) {
      throw notReady(error)
    }
  }

  /** Has a Session go on with this agent, by a message. Until the daemon says that it moved, the agent before has it.
   * @param native The Session, of any agent of this daemon.
   * @param input Prompt and operation.
   * @param move Where it comes from and goes to.
   * @param messageId Delivery key, reused on every retry.
   * @param signal Caller cancellation before delivery starts.
   * @returns The accepted receipt, and the Session as it is then unless the message waits.
   */
  async moveHere(
    native: NativeRef, { whenBusy, ...input }: Delivery, move: Move, messageId: MessageId, signal: AbortSignal,
  ): Promise<{ readonly receipt: SendReceipt; readonly session?: NativeSession }> {
    if (native.instance !== this.instance) {
      throw new ProviderFailure('not-switched', 'The Session belongs to another installation')
    }
    const receipt = whenBusy === 'queue'
      ? await this.enqueue(native, input, messageId, signal, move)
      : await this.deliver(native, input, messageId, signal, move)
    if (receipt.isQueued) return { receipt }
    return withLease(this.runtime, signal, async (guard) => {
      const found = (await guard.run(client => client.fetchAgent(native.id))).take()
      const session = found && nativeSession(this.agent, found.agent, this.instance, guard.lease.serverId)
      if (!session) {
        throw new ProviderFailure('unknown-result', 'The daemon does not have the Session with this agent')
      }
      return { receipt, session }
    }, ({ outcome }) => valueOf(outcome))
  }

  private deliver(
    native: NativeRef, input: Delivery, messageId: MessageId, signal: AbortSignal, move?: Move,
  ): Promise<SendReceipt> {
    // Decided before any await, so no other message to this agent can pass the checks below meanwhile.
    const held = this.claims.get(native.id)
    const isOtherMessage = held !== undefined && held.messageId !== messageId
    if (isOtherMessage && (held.attempts > 0 || held.isVerifying)) {
      return Promise.reject(new ProviderFailure('busy', 'Another message to this agent is being delivered'))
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
    const goal = goalCommand(this.agent, textOf(input.prompt))
    // One an agent that goes on by itself carries out beside its turns.
    const isAside = goal !== undefined && this.agent.goals?.pauses !== undefined
    const isStart = startsGoal(goal)
    return withLease(this.runtime, signal, async (guard) => {
      if ('verifying' in start) {
        claim = await this.handOver(guard, native.id, start.verifying, messageId)
      }
      // No other message can take a claim while a call is delivering under it (handOver needs no attempt in
      // flight, settle frees only an idle claim), so from here the guard only has the connection to check.
      // Its check, the new process and the message go together: a second message or a change of the mode in between would find
      // the process gone, or cut the turn off.
      const { answer, sessionId, earlier, note, moved } = await this.options.line.run(native.id, async () => {
        let found = (await guard.run(client => client.fetchAgent(native.id))).take()
        if (!found) {
          throw new ProviderFailure('not-found', 'The daemon has no such agent')
        }
        let moved: ReadyMove | undefined
        if (move !== undefined) {
          const ready = await this.readyToMove(guard, found.agent, move)
          if ('agent' in ready) found = ready
          else moved = ready
        }
        const isAnew = moved === undefined && await this.makeReady(guard, found.agent)
        // Paseo would interrupt a busy agent, which a plain send never asks for. A retry of the message that started the
        // current turn goes through: the daemon answers it from its receipt without interrupting.
        const isRefused = moved === undefined && input.whenBusy === undefined && goal === undefined && isBusy(found.agent)
        if (isRefused && !(await guard.run(client => startedLatestTurn(client, native.id, messageId))).take()) {
          throw new ProviderFailure('busy', 'The agent is working on another turn')
        }
        if (isAside && (moved !== undefined || isStart && !await this.knowsMode(guard, native))) {
          throw new ProviderFailure('message-first', 'The agent has not been told its mode by a turn yet')
        }
        const { text, images, attachments: references } = outgoing(input.prompt, this.agent)
        const sessionId = found.agent.metadata?.[originKey] === true ? sessionIdOf(found.agent) : undefined
        const earlier = sessionId && await this.parts.launches.earlier.read(sessionId)
        const attachments = [...(earlier === undefined ? [] : [earlierConversation(earlier)]), ...references]
        const mark = forgeMark(found.agent.metadata, messageId, input.prompt)
        if (mark) await guard.write(client => client.setAgentMetadata(native.id, mark))
        const note = goalNoted(goal, found.agent.metadata)
        if (isStart && note !== undefined) {
          // Before it is sent: a goal nobody knows of would go on through a change of the mode.
          await guard.write(client => client.setAgentMetadata(native.id, note))
        }
        // The daemon answers a retry from its receipt, for a turn that may have begun in the mode before.
        const isFirst = held === undefined || isOtherMessage
        const answer = guard.write((client) => {
          progress.attempt = 'unsettled'
          if (!isAside && isFirst) {
            this.options.handed.add(native.id, messageId)
          }
          const more = { ...(images.length === 0 ? {} : { images }), ...(attachments.length === 0 ? {} : { attachments }) }
          if (moved !== undefined) {
            return client.switchAgentProvider(native.id, { ...moved.options, provider: moved.provider, text, messageId, ...more })
          }
          return client.sendAgentMessage(native.id, text, {
            // A goal command starts no turn, and in the queue it would wait past a change of the mode.
            messageId, activeTurnBehavior: isAside ? 'steer' : input.whenBusy ?? 'interrupt', ...more,
          })
        })
        const answered = answer.then(() => undefined, () => undefined)
        // An answer that is lost would hold up a retry, so it is only waited for where the next request could do harm before
        // it: a new process still shows the old failure, and a goal must have started to be paused.
        if (isAnew || isAside || moved !== undefined) {
          await answered
        }
        return { answer, sessionId, earlier, note, moved }
      })
      // Once handed over, its outcome is recorded whatever happened meanwhile.
      let isQueued = false
      try {
        isQueued = (await answer).deliveryStatus === 'queued'
      } catch (error) {
        const refusal = moveRefusal(error)
        if (moved === undefined || refusal === undefined) {
          const failure = delivered(error)
          // Only a conflict proves the daemon answered for this id. Anything else may still start the turn.
          if (failure instanceof ProviderFailure && failure.code === 'conflict') {
            progress.attempt = 'answered'
          }
          throw failure
        }
        // The daemon answered, so nothing is on its way any more.
        progress.attempt = 'not-sent'
        const outcome = (await guard.run(client => outcomeOfMove(client, native.id, moved.provider, messageId))).take()
        if (outcome !== 'taken') {
          const code = outcome === 'stayed' ? 'not-switched' : 'unsupported'
          throw new ProviderFailure(code, 'The daemon did not have the other agent take the message', { cause: error, reason: proseWithoutKeys(refusal) })
        }
      }
      progress.attempt = 'answered'
      if (moved !== undefined && isQueued) {
        // Others waited for the agent it is on, which are taken first. The Session goes when the turn of this one comes.
        const { provider, options: { modeId } } = moved
        const landing = { provider, supplierId: moved.supplierId, modeId }
        await guard.write(client => client.setAgentMetadata(native.id, queuedMove(messageId, landing))).catch(this.parts.report)
      } else if (moved !== undefined) {
        const noting = guard.write(client => client.setAgentMetadata(native.id, { ...moved.after, ...note }))
        await noting.catch(this.parts.report)
      }
      if (!isStart && note !== undefined) {
        const noting = guard.write(client => client.setAgentMetadata(native.id, note))
        await noting.catch(this.parts.report)
      }
      if (sessionId) {
        // Left in place it would only go along once more.
        const clearing = guard.write(client => client.setAgentMetadata(native.id, { [originKey]: null }))
        // Kept as long as the mark is, or the next message would seem to go without it.
        await clearing.then(() => this.parts.launches.earlier.drop(sessionId)).catch(this.parts.report)
      }
      const isWithout = sessionId !== undefined && earlier === undefined
      const receipt: SendReceipt = {
        operationId: input.operationId, messageId, status: 'accepted', ...(isQueued ? { isQueued } : {}),
        ...(isWithout ? { withoutOrigin: true } : {}),
      }
      return receipt
    }, ({ outcome }) => {
      // Settled before the result goes out, so the next message sees the agent free at once.
      if ('verifying' in start) {
        start.verifying.isVerifying = false
      }
      if (claim) {
        this.settle(native.id, claim, progress.attempt)
      }
      if ('error' in outcome) {
        throw translate(outcome.error)
      }
      return outcome.value
    })
  }

  /** The daemon tells that a turn ended a moment before it takes the agent for idle. A message that waited for that end is there
   * at once.
   * @param guard The moving request.
   * @param agent Daemon agent as just read.
   * @returns The agent once it is idle, or still busy when a turn runs or waits for the user.
   */
  private async settledAfterTurn(guard: Guard<Client>, agent: AgentSnapshot): Promise<AgentSnapshot> {
    let now = agent
    const isSettling = () => isBusy(now) && !now.activeTurn && now.pendingPermissions.length === 0
    for (let waited = 0; waited < settleMs && isSettling(); waited += settlePollMs) {
      await guard.run(() => delay(settlePollMs))
      now = (await guard.run(client => client.fetchAgent(agent.id))).take()?.agent ?? now
    }
    return now
  }

  /** Everything before the daemon is asked to move a Session, none of which touches it where it is.
   * @param guard The moving request.
   * @param agent Daemon agent as just read.
   * @param move Where it goes.
   * @returns What to ask for, or the agent when it is with this one already, as after a move from another window, on what the
   * move asks for.
   * @throws `busy` while a turn runs, and `not-switched` for all else.
   */
  private async readyToMove(
    guard: Guard<Client>, agent: AgentSnapshot, { from, to }: Move,
  ): Promise<ReadyMove | { readonly agent: AgentSnapshot }> {
    if (isBusy(await this.settledAfterTurn(guard, agent))) {
      throw new ProviderFailure('busy', 'The conversation can only move between turns')
    }
    try {
      const snapshot = await loadedProvider(guard, this.agent, agent.cwd)
      const { supplier, options } = await this.moveOptions(guard, agent, to, snapshot)
      const provider = await this.storeFor(guard, supplier)
      const isHere = isProviderOf(this.agent.provider, agent.provider) && sharesSessions(this.agent, agent, to.supplierId)
      if (isHere || provider === agent.provider) {
        return { agent: await this.options.adopt(guard, agent, to, options.providerOptions) }
      }
      const { cwd, metadata } = agent
      const { supplierId } = to
      const landing = { provider, supplierId, modeId: options.modeId }
      const { record, brought, settled } = await changesOf(this.agent, from, agent, landing, Date.now())
      await this.admit(guard, supplier, { provider, cwd, model: options.model })
      await this.parts.launches.prepare(guard, { provider, metadata: { ...metadata, ...record, ...brought }, model: options.model })
      await guard.write(client => client.setAgentMetadata(agent.id, record))
      return { provider, supplierId, options, after: { ...settled, ...brought } }
    } catch (error) {
      throw notReady(error)
    }
  }

  /** The history shows a message that arrived, or the daemon's queue when it could not join the turn at once. That it is missing
   * only proves the opposite when this provider holds no delivery of it: then the Host was started anew, and with it the daemon
   * the message was on its way to.
   * @param native Agent the message went to.
   * @param messageId Its delivery key.
   * @param signal Caller cancellation.
   * @returns What became of it.
   */
  async reconcile(native: NativeRef, messageId: MessageId, signal: AbortSignal): Promise<Reconciled> {
    const foreign = foreignAgent(native, this.agent, this.instance)
    if (foreign) {
      throw foreign
    }
    return withLease(this.runtime, signal, async (guard) => {
      const queue = (await guard.run(client => client.listAgentQueue(native.id))).take()
      if (queue.items.some(({ id }) => id === messageId)) return 'accepted'
      // The queue can drain before the next timeline update. Absence, even after a restart, is no refusal.
      let cursor: TimelineQuery = { ...newestTurn, limit: pageSize }
      for (;;) {
        const requested: TimelineQuery = cursor
        const page: TimelinePage = (await guard.run(client => client.fetchAgentTimeline(native.id, requested))).take()
        if (page.entries.some(({ item }) => item.type === 'user_message'
          && (item.messageId === messageId || item.clientMessageId === messageId))) return 'accepted'
        const first = page.entries[0]
        if (!page.hasOlder || page.staleCursor || first === undefined) return 'unknown'
        if (requested.direction === 'before' && first.seqStart >= requested.cursor.seq) return 'unknown'
        cursor = { direction: 'before', cursor: { epoch: page.epoch, seq: first.seqStart }, limit: pageSize, wholeTurns: true }
      }
    }, ({ outcome }) => valueOf(outcome))
  }

  /** @param guard The creating request.
   * @param cwd Directory to open.
   * @returns The daemon's workspace for it.
   */
  private async workspaceOf(guard: Guard<Client>, cwd: string): Promise<string> {
    const opened = (await guard.run(client => client.openProject(cwd))).take()
    if (!opened.workspace) {
      const code = opened.errorCode === 'directory_not_found' ? 'invalid' : 'offline'
      throw new ProviderFailure(code, opened.error ?? 'The daemon did not open the directory')
    }
    return opened.workspace.id
  }

  /** Takes over a Session the agent made elsewhere, on the connection it was made on. The daemon's own record of it goes when
   * that fails, so it is listed again; the agent's file of the conversation is not touched by that (paseo 0.22.4
   * handleDeleteAgentRequest).
   * @param guard The creating request.
   * @param request The Session to claim it for.
   * @param key The agent's own id of it.
   * @returns The daemon's agent.
   */
  private async takeOver(guard: Guard<Client>, request: Reservation, key: string): Promise<AgentSnapshot> {
    const { input: { cwd, supplierId }, proposedId, resources } = request
    const supplier = this.agent.suppliers.find(({ id }) => id === supplierId)
    const choices = supplier?.places === undefined ? await terminalChoices(guard, this.agent, new Set([key])) : undefined
    const choice = choices?.get(key)
    if (choice && 'terminalProblem' in choice) throw new ProviderFailure('unsupported', 'The terminal connection is unknown', choice)
    if (choices && (!choice || choice.supplierId !== supplierId)) {
      throw new ProviderFailure('stale', 'The terminal connection changed')
    }
    if (supplier === undefined && supplierId !== undefined && supplierId !== officialSupplier) {
      throw new ProviderFailure('unsupported', 'The connection of this Session was removed')
    }
    const model = choice?.modelId
    const known = await importedAs(guard, this.agent, key)
    if (known && !isDeepStrictEqual(placesOf(this.agent, known), currentPlaces(this.agent, supplier) ?? {})) {
      const reason = 'A conversation with the same id that another model provider keeps is already here, so this one cannot be taken over.'
      throw new ProviderFailure('conflict', 'The daemon has another Session of this id', { reason })
    }
    if (known?.metadata?.[sessionMetadataKey] !== undefined) {
      throw new ProviderFailure('conflict', 'The Session is already here')
    }
    // The daemon would let it go on in a mode of its own choice, and does not tell the one it had in the terminal.
    const modeId = mostCautiousModeId(this.agent)
    const metadata = {
      ...startingIn(modeId), ...chosenIn(this.agent, modeId), [sessionMetadataKey]: proposedId,
      ...(model === undefined ? {} : { [modelMetadataKey]: model }),
      ...supplierMetadata(this.agent, supplier), ...launchMetadata({ ...resources.carried, directories: [] }),
    }
    const provider = await this.storeFor(guard, supplier)
    await this.admit(guard, supplier, { provider, cwd, model })
    await this.parts.launches.prepare(guard, { provider, metadata, model })
    let taken: AgentSnapshot
    try {
      if (known) {
        // Left by a take-over that did not finish. The conversation may have gone on in the terminal since.
        await guard.write(client => client.deleteAgent(known.id))
      }
      const agent = await this.import(guard, { provider, key, cwd, supplier })
      if (model !== undefined && agent.model !== model) await guard.write(client => client.setAgentModel(agent.id, model))
      await guard.write(client => client.setAgentMetadata(agent.id, metadata))
      taken = { ...agent, model: model ?? agent.model, metadata: { ...agent.metadata, ...metadata } }
    } catch (error) {
      throw await this.notTaken(guard, key, error)
    }
    return this.inOwnMode(guard, taken, true)
  }

  /** @param guard The creating request.
   * @param key The agent's own id of a Session.
   * @param error Why it was not imported and claimed.
   * @returns The failure: certain once the daemon has nothing left of it, and an unknown outcome when it cannot be asked.
   */
  private async notTaken(guard: Guard<Client>, key: string, error: unknown): Promise<unknown> {
    const failure = delivered(error)
    try {
      const left = await importedAs(guard, this.agent, key)
      if (left) {
        await guard.write(client => client.deleteAgent(left.id))
      }
    } catch {
      // The connection is gone, and the first failure says more.
      return failure
    }
    return failure instanceof ProviderFailure && failure.code !== 'unknown-result'
      ? failure : new ProviderFailure('unsupported', 'The Session was not taken over', { cause: error, reason: reasonOf(error) })
  }

  /** The last step of every way a Session comes about. One that cannot be put in its own mode is not left behind in another.
   * @param guard The creating request.
   * @param agent The daemon's agent.
   * @param isStartedBefore See `enterOwnMode`.
   * @returns The agent in its own mode.
   */
  private async inOwnMode(guard: Guard<Client>, agent: AgentSnapshot, isStartedBefore = false): Promise<AgentSnapshot> {
    try {
      return await this.enterOwnMode(guard, agent, isStartedBefore)
    } catch (error) {
      const said = await this.lastWords(guard, agent.id)
      try {
        await guard.write(client => client.deleteAgent(agent.id))
      } catch (failure) {
        // Nothing offers it, and it is set to its mode with the next connection (`settleLeft`).
        throw new ProviderFailure('unknown-result', 'The Session was not put in its mode', { cause: [error, failure] })
      }
      // The daemon may find out only as it sets the mode that the command did not start.
      const refused = error instanceof ProviderFailure ? error.reason : reasonOf(error)
      const reason = said ?? refused
      throw new ProviderFailure('unsupported', 'The Session could not be put in its mode', { cause: error, ...(reason === undefined ? {} : { reason }) })
    }
  }

  /** @param guard The creating request.
   * @param agentId An agent that failed and is about to go.
   * @returns What its command said as it ended, of which a refusal only tells the exit code.
   */
  private async lastWords(guard: Guard<Client>, agentId: string): Promise<string | undefined> {
    try {
      // The daemon refuses first and writes this down a moment later, at the end of the last reply when there is one.
      for (let waited = 0; waited < lastWordsMs; waited += lastWordsPollMs) {
        const { entries } = (await guard.run(client => client.fetchAgentTimeline(agentId, newestTurn))).take()
        const newest = entries.at(-1)?.item
        const text = newest?.type === 'assistant_message' ? newest.text : ''
        const startsAt = text.lastIndexOf(systemErrorPrefix)
        if (startsAt >= 0) {
          return proseWithoutKeys(text.slice(startsAt + systemErrorPrefix.length))
        }
        await guard.run(() => delay(lastWordsPollMs))
      }
    } catch {
      // The refusal has to do as the reason.
      return undefined
    }
    return undefined
  }

  /** Sets a Session to the mode it is to start in, after which it is offered. Doing it again changes nothing.
   * @param guard The request, which prepared the agent's start.
   * @param agent The agent, as created or taken over.
   * @param isStartedBefore Whether its process may be from before the daemon knew what the Session brings. One the daemon takes
   * over starts without the instructions, the tools it may not use and all else, and would keep to that.
   * @returns The agent in its own mode.
   * @throws When the daemon does not set the mode, or the agent is in another one all the same.
   */
  private async enterOwnMode(guard: Guard<Client>, agent: AgentSnapshot, isStartedBefore = false): Promise<AgentSnapshot> {
    const modeId = startingMode(agent.metadata)
    if (modeId === undefined) {
      return agent
    }
    // One taken over may already go on by itself, in the mode it had there.
    await guard.write(client => pauseGoal(client, this.agent, agent))
    if (isStartedBefore) {
      await this.restart(guard, agent.id)
    }
    await guard.write(client => client.setAgentMode(agent.id, modeId))
    const found = (await guard.run(client => client.fetchAgent(agent.id))).take()
    if (found?.agent.currentModeId !== modeId) {
      throw new ProviderFailure('unsupported', 'The daemon did not set the mode of the Session')
    }
    const reached = settled({ ...agent, currentModeId: modeId })
    await guard.write(client => client.setAgentMetadata(agent.id, { ...reached.patch, ...modeSetNow(this.agent) }))
    return reached.agent
  }

  /** Finishes Sessions whose Host or daemon ended before they were in their own mode. Until then nothing offers them.
   * @param agents The daemon's agents as a connection finds them.
   * @param signal Ends with the connection.
   */
  private async settleLeft(agents: readonly AgentSnapshot[], signal: AbortSignal): Promise<void> {
    const left = agents.filter(({ id, provider, metadata }) => (
      isProviderOf(this.agent.provider, provider) && startingMode(metadata) !== undefined && !this.settling.has(id)
      // A connection's own command is only started for what the user does.
      && this.agent.suppliers.find(supplier => supplier.id === supplierIdOf({ provider, metadata }))?.command === undefined
    ))
    left.forEach(({ id }) => { this.settling.add(id) })
    for (const agent of left) {
      try {
        await this.options.line.run(agent.id, () => withLease(this.runtime, signal, async (guard) => {
          // Its creation may have finished since it was listed, and the user may have chosen another mode by now.
          const now = (await guard.run(client => client.fetchAgent(agent.id))).take()?.agent
          if (now === undefined || startingMode(now.metadata) === undefined) {
            return
          }
          await supply(guard, this.runtime, this.agent, connectionOf(this.agent, now), now)
          await this.parts.launches.prepare(guard, now)
          await this.enterOwnMode(guard, now, true)
        }, ({ outcome }) => { valueOf(outcome) }))
      } catch (error) {
        // A lost connection explains it, and the next one finds the Session again.
        if (!signal.aborted) {
          this.parts.report(error)
        }
      } finally {
        this.settling.delete(agent.id)
      }
    }
  }

  private async import(
    guard: Guard<Client>,
    { provider, key, cwd, supplier }: {
      readonly provider: string
      readonly key: string
      readonly cwd: string
      readonly supplier: PaseoSupplier | undefined
    },
  ): Promise<AgentSnapshot> {
    const workspaceId = await this.workspaceOf(guard, cwd)
    // An import takes no metadata, and the runtime's plugin has to know the connection as the agent is opened.
    const labels = supplier && { [supplierMetadataKey]: supplier.id }
    const request = { providerId: provider, providerHandleId: key, cwd, workspaceId, ...(labels ? { labels } : {}) }
    return guard.write(client => client.importAgent(request))
  }

  /** @param native Agent to take back.
   * @param input The user message to go back to just before, and what to restore.
   * @param signal Caller cancellation before the request is sent.
   */
  async rewind(native: NativeRef, { to, scope }: RewindInput, signal: AbortSignal): Promise<void> {
    requireOwnAgent(native, this.agent, this.instance)
    await withLease(this.runtime, signal, async (guard) => {
      const found = (await guard.run(client => client.fetchAgent(native.id))).take()
      if (!found) {
        throw new ProviderFailure('not-found', 'The daemon has no such agent')
      }
      if (isBusy(found.agent)) {
        throw new ProviderFailure('busy', 'The conversation can only go back between turns')
      }
      await this.admit(guard, connectionOf(this.agent, found.agent), found.agent)
      await this.parts.launches.prepare(guard, found.agent)
      const left = found.agent.persistence?.sessionId
      if (scope !== 'files' && left !== undefined) {
        // Agents go back by going on in a copy. Marked first, since what is left behind would look like one made elsewhere.
        await guard.write(client => client.setAgentMetadata(native.id, marked(found.agent.metadata, leftPrefix, left, true)))
      }
      try {
        if (found.agent.status === 'closed') {
          await guard.write(client => startAnew(client, this.agent, native.id))
        }
        await guard.write(client => client.rewindAgent(native.id, to, scope))
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error)
        throw new ProviderFailure(rewindFailure(reason, scope), 'The daemon did not go back', { cause: error, reason })
      }
    }, ({ outcome }) => { valueOf(outcome) })
  }

  /** The step before a write: what the connection starts with, such as its key, is in place.
   * @param guard The writing request.
   * @param supplier Connection of the Session, or undefined for the agent's own account.
   * @param session Where the Session works, and its model.
   */
  private async admit(
    guard: Guard<Client>, supplier: PaseoSupplier | undefined,
    session: { readonly provider: string; readonly cwd: string; readonly model?: string | null | undefined },
  ): Promise<void> {
    await supply(guard, this.runtime, this.agent, supplier, session)
  }

  /** What goes before a message: the key of its connection, what its process starts with, and a new process where the one that
   * runs may hold on to a sign-in that no longer does.
   * @param guard The delivering request.
   * @param agent Daemon agent as just read.
   * @returns Whether its process was started anew.
   */
  private async makeReady(guard: Guard<Client>, agent: AgentSnapshot): Promise<boolean> {
    await this.admit(guard, connectionOf(this.agent, agent), agent)
    await this.parts.launches.prepare(guard, agent)
    if (!await this.holdsOldSignIn(guard, agent)) {
      return false
    }
    // The message was not handed over, so a failure is no unknown outcome.
    await this.restart(guard, agent.id)
    return true
  }

  /** @param guard The request, which prepared the agent's start.
   * @param agentId Agent to start anew.
   * @throws With the reason its command gave, when it does not start.
   */
  private async restart(guard: Guard<Client>, agentId: string): Promise<void> {
    try {
      await guard.write(client => startAnew(client, this.agent, agentId))
    } catch (error) {
      throw new ProviderFailure('offline', 'The agent did not start anew', { cause: error, reason: reasonOf(error) })
    }
  }

  /** @param guard The delivering request.
   * @param native Agent asked about.
   * @returns Whether a turn has told the process that runs now the mode the Session is in. Read anew, since the process may
   * just have been started.
   */
  private async knowsMode(guard: Guard<Client>, { id }: NativeRef): Promise<boolean> {
    const found = (await guard.run(client => client.fetchAgent(id))).take()
    // With the connection the daemon may have started, and every agent with it.
    const processSince = Math.max(guard.lease.connectedAt, this.processes.of(id))
    return found !== null && (await guard.run(client => knowsMode(client, found.agent, processSince, this.options.handed))).take()
  }

  /** The daemon keeps an agent's process from one turn to the next. The process has the key of a connection from its start, Codex
   * 0.177.4 never reads a sign-in again that took the place of a refused one, and Claude Code 2.1.354 takes over a second to
   * notice changed settings. So a user who signed in, changed the account or corrected the key would be refused again.
   * @param guard The delivering request.
   * @param agent Daemon agent as just read.
   * @returns Whether its newest turn failed for its sign-in, key or allowance and its process still runs, with nothing else under way.
   */
  private async holdsOldSignIn(guard: Guard<Client>, agent: AgentSnapshot): Promise<boolean> {
    if (agent.lastError === undefined || agent.status === 'closed' || isBusy(agent)) {
      return false
    }
    const { entries } = (await guard.run(client => client.fetchAgentTimeline(agent.id, newestTurn))).take()
    const failure = newestFailure(entries, this.agent, hasOwnSignIn(this.agent, supplierIdOf(agent)))
    if (failure === undefined || !signInFailures.has(failure)) {
      return false
    }
    // The daemon sends what waits by itself. Starting anew would cut that turn off.
    const { items, held } = (await guard.run(client => client.listAgentQueue(agent.id))).take()
    return items.length === 0 || held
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

  /** Offers are built where they are handed out (`outlet`), so none goes out from a lost connection, and a frame
   * shows an agent as this view last read it.
   */
  private async *observe(lease: Lease<Client>, scope: AbortSignal): AsyncGenerator<Offer<NativeFrame>> {
    const guard = new Guard(lease, scope)
    const offer = (frame: () => NativeFrame) => offerFrom(guard, frame)
    const changes = new UpdateBuffer<AgentUpdate>()
    let subscription: ReturnType<Client['observeAgents']> | undefined
    let stop = () => {}
    const ref = (id: string): NativeRef => ({ provider: providerKey(this.agent), instance: this.instance, id: brandString<NativeId>(id) })
    const project = (agent: AgentSnapshot) => nativeSession(this.agent, agent, this.instance, lease.serverId)
    const upsert = (agent: AgentSnapshot) => offer(() => {
      const session = project(agent)
      return session ? { kind: 'upsert', entry: session } : { kind: 'remove', key: ref(agent.id) }
    })
    // A Session that went on with another agent is told of by that one's provider, and is not gone.
    const isOwn = ({ provider }: AgentSnapshot) => isProviderOf(this.agent.provider, provider)
    // It is told of once it says where it came from: until then it seems to be on the connection it was made on.
    const recorded = async (agent: AgentSnapshot): Promise<AgentSnapshot> => {
      if (!isOwn(agent) || !hasArrived(agent)) return agent
      try {
        const now = await recordArrival(guard, this.agent, this.parts.agents, agent)
        agents.set(now.id, now)
        return now
      } catch (error) {
        // The next change of the agent begins another attempt.
        if (!scope.aborted) this.parts.report(error)
        return agent
      }
    }
    // Later pages and buffered updates interleave, so an older copy of an agent must not replace a newer one.
    const agents = new Map<string, AgentSnapshot>()
    const isLatest = (agent: AgentSnapshot) => {
      const known = agents.get(agent.id)
      const isOlder = known !== undefined && Date.parse(agent.updatedAt) < Date.parse(known.updatedAt)
      if (!isOlder) {
        agents.set(agent.id, agent)
        this.processes.saw(agent)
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
      // Nothing is asked or handed out from the first page except through the guard: further pages and frames check.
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
      const baseline = await Promise.all([...agents.values()].map(recorded))
      // It goes on when this reader leaves: the next one would only find the same Sessions unfinished.
      void this.settleLeft(baseline, lease.lost)
      yield offer(() => ({
        kind: 'baseline',
        entries: baseline.map(project).filter(session => session !== undefined),
      }))
      for await (const change of changes.drain(scope)) {
        if (change.kind === 'remove') {
          agents.delete(change.agentId)
          yield offer(() => ({ kind: 'remove', key: ref(change.agentId) }))
          continue
        }
        if (isLatest(change.agent) && isOwn(change.agent)) {
          yield upsert(await recorded(change.agent))
        }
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

/** Selected options must be on offer now for this directory. Without a selection the daemon's default is used, and
 * creation fails when that default may not be offered (§5.1).
 * @param agent The agent asked for.
 * @param snapshot Its daemon entry for the directory.
 * @param input Requested options.
 * @returns Model and mode for the daemon, and the connection when it is not the agent's own account.
 */
function creationOptions(
  agent: PaseoAgent, snapshot: ProviderSnapshot | undefined,
  input: Pick<CreateInput, 'supplierId' | 'modelId' | 'strengthId' | 'modeId' | 'directories'>,
) {
  if (!snapshot?.enabled) {
    throw new ProviderFailure('unsupported', 'The agent is disabled in the private daemon')
  }
  if (snapshot.status !== 'ready') {
    throw new ProviderFailure('offline', 'The agent is not ready for this directory')
  }
  const { supplier, modelId: model, strengthId } = chosenModel(agent, snapshot, input)
  const modes = modeEntries(agent, snapshot.modes ?? [])
  const modeId = input.modeId ?? defaultModeId(modes, snapshot.defaultModeId)
  if (modeId === undefined || !modes.some(mode => mode.id === modeId)) {
    throw new ProviderFailure('invalid', 'No selected or default mode is offered for this directory')
  }
  if (input.directories?.length && !agent.takesDirectories) {
    throw new ProviderFailure('unsupported', 'The agent takes no further directories')
  }
  return { supplier, options: { model, modeId, ...(strengthId === undefined ? {} : { thinkingOptionId: strengthId }) } }
}
