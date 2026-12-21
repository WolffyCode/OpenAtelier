/** An agent's conversations in the private daemon: the newest history window merged with live rows, and the open requests. */
import { isDeepStrictEqual } from 'node:util'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { InstanceId, NativeRef } from '@openatelier/agent-contracts/host'
import type {
  Command, ConversationFrame, Cursor, EarlierPage, ItemId, MessageId, Pending, QueuedMessage, SearchInput, SearchPage, SessionState, Task,
  TaskId, TurnId, Usage,
} from '@openatelier/agent-contracts/public'
import type { Lease, Runtime } from '@openatelier/paseo-runtime'
import type { SessionOutboundMessage } from '@getpaseo/protocol/messages'
import type { PaseoAgent, PermissionRequest } from './agent.ts'
import type { AgentSnapshot, PaseoClient as Client, QueueState, TimelineEntry, TimelineMatches, TimelinePage } from './client.ts'
import { ProviderFailure } from './failure.ts'
import { pendingOf } from './interactions.ts'
import { Guard, leases, type Offer, offerFrom, outlet, scoped, valueOf, withLease } from './leases.ts'
import type { CallNotes } from './call-notes.ts'
import { callOf, withCalls } from './request-calls.ts'
import type { PaseoCommands } from './commands.ts'
import { type Brought, launchOf, type PaseoLaunches } from './launches.ts'
import { queuedPrompt } from './message.ts'
import type { PaseoOptions } from './options.ts'
import { foreignAgent, requireOwnAgent, stoppedTurn, stoppedTurns } from './sessions.ts'
import { cursorOf, publicRow, publicRows, TimelineRows } from './rows.ts'
import { changesTasks, type PaseoTasks, taskEvents } from './tasks.ts'
import { UpdateBuffer } from './update-buffer.ts'

type TimelineMessage = Extract<SessionOutboundMessage, { type: 'agent_stream' | 'agent.timeline.replacement' | 'agent.timeline.rewind' }>
/** A daemon timeline message for this agent, the end of the subscription, or a hint to read again what is beside the history. */
type Change = TimelineMessage | { readonly type: 'failed'; readonly error: unknown } | { readonly type: 'queue' } | { readonly type: 'settings' }
  | { readonly type: 'commands'; readonly commands: readonly Command[] } | { readonly type: 'tasks' }

/** How much of a conversation one reader holds. Set by the deployment (§5.2). */
export interface TimelineLimits {
  /** Rows of the newest whole turns sent in a baseline. */
  readonly windowRows: number
  /** Live changes a reader may fall behind by before it gets a fresh baseline instead. */
  readonly backlogLimit: number
}

/** What a conversation is put together from. */
export interface TimelineParts {
  readonly limits: TimelineLimits
  /** Reads what can be changed about a Session. */
  readonly options: PaseoOptions
  readonly commands: PaseoCommands
  /** Tells what the Session brings. */
  readonly launches: PaseoLaunches
  /** Lists what the agent has started. */
  readonly tasks: PaseoTasks
  /** What is known of calls besides the history. */
  readonly notes: CallNotes
  /** Host warning for commands that could not be read: the conversation goes on without them. */
  readonly report: (error: unknown) => void
}

const turnEnds = new Set(['turn_completed', 'turn_failed', 'turn_canceled'])

/** @param id A row id made by `publicRow`.
 * @returns The timeline and event it stands for.
 */
function positionOf(id: ItemId): { epoch: string; anchor: number } {
  const separator = id.lastIndexOf(':')
  const digits = id.slice(separator + 1)
  if (separator <= 0 || !/^\d+$/u.test(digits)) {
    throw new ProviderFailure('invalid', 'The row is not one of this conversation')
  }
  return { epoch: id.slice(0, separator), anchor: Number(digits) }
}

/** @param message Any daemon message.
 * @param agentId Followed agent.
 * @returns Whether it changes that agent's timeline.
 */
function isTimelineMessage(message: SessionOutboundMessage, agentId: string): message is TimelineMessage {
  const isTimeline = message.type === 'agent_stream' || message.type === 'agent.timeline.replacement' || message.type === 'agent.timeline.rewind'
  return isTimeline && message.payload.agentId === agentId
}

/** @param agent Daemon agent.
 * @returns The turn it is in, or null between turns.
 */
function activeTurn(agent: AgentSnapshot): NonNullable<SessionState['turn']> | null {
  const turn = agent.activeTurn
  if (!turn) {
    return null
  }
  return { id: brandString<TurnId>(turn.turnId), ...(turn.startedAt === null ? {} : { startedAt: Date.parse(turn.startedAt) }) }
}

/** @param usage What the daemon reports of the context and cost.
 * @returns The Session's usage, or undefined until the agent reported its context.
 */
function usageOf(usage: AgentSnapshot['lastUsage']): Usage | undefined {
  const { contextWindowUsedTokens: used, contextWindowMaxTokens: size, totalCostUsd } = usage ?? {}
  if (used === undefined) {
    return undefined
  }
  return {
    used, ...(size === undefined ? {} : { size }),
    ...(totalCostUsd === undefined ? {} : { cost: { amount: totalCostUsd, currency: 'USD' } }),
  }
}

/** @param queue The agent's queue in the daemon.
 * @returns The user's messages in it. Reports of other agents wait there as well and are no messages of the user's.
 */
function queueOf(queue: Pick<QueueState, 'items' | 'meta'>): Required<Pick<SessionState, 'queue' | 'queueHeld'>> {
  const items = queue.items.filter(({ sender }) => sender.kind === 'user').map((item): QueuedMessage => ({
    messageId: brandString<MessageId>(item.id), prompt: queuedPrompt(item), queuedAt: Date.parse(item.enqueuedAt),
  }))
  return { queue: items, queueHeld: queue.meta.held && items.length > 0 }
}

/** What one open conversation holds between changes. */
interface OpenView {
  readonly agentId: string
  readonly rows: TimelineRows
  readonly pending: Map<string, PermissionRequest>
  /** The turn that runs. */
  readonly turnId: string | undefined
  /** The agent's own id of the conversation. */
  readonly sessionId: string | undefined
  /** The agent's modes when it was read. */
  readonly modes: AgentSnapshot['availableModes']
  readonly queue: ReturnType<Client['agentQueue']>
  /** The settings the reader has. */
  readonly settings: SessionState
  /** Whether a read of the settings is on its way. */
  readonly reading: { isDue: boolean }
  /** Asks for the settings to be read again. */
  readonly hint: () => void
  /** What the agent has started, as the reader has it, and whether a read of it is on its way. */
  readonly started: { tasks: readonly Task[]; isDue: boolean }
}

/** What the calls of open requests are found by. */
type Asking = Pick<OpenView, 'agentId' | 'rows' | 'pending' | 'turnId' | 'sessionId'>

/** Live conversations of one agent. */
export class PaseoTimeline {
  /** @param runtime Shared private daemon.
   * @param instance Installation that owns the agents.
   * @param agent The agent served.
   * @param parts What a conversation shows besides its history, and how much of it one reader holds.
   */
  constructor(
    private readonly runtime: Runtime<Client>,
    private readonly instance: InstanceId,
    private readonly agent: PaseoAgent,
    private readonly parts: TimelineParts,
  ) {}

  /** This provider keeps nothing per reader between calls, so every follow starts with a baseline; `from` only tells
   * the reader's position, and a cursor from another connection or timeline is never trusted.
   * @param native Followed agent.
   * @param _from Reader's last cursor.
   * @param signal Ends the stream.
   * @returns A baseline per connection, then row upserts, retirements and the open requests.
   */
  follow(native: NativeRef, _from: Cursor | undefined, signal: AbortSignal): AsyncIterableIterator<ConversationFrame> {
    return outlet(this.frames(native, signal))
  }

  /** @param native Read agent.
   * @param before Oldest row the reader holds.
   * @param signal Caller cancellation.
   * @returns The whole turns right before it.
   */
  async earlier(native: NativeRef, before: ItemId, signal: AbortSignal): Promise<EarlierPage> {
    const { epoch, anchor } = positionOf(before)
    const page = await this.read(native, signal, async (guard) => {
      const limit = this.parts.limits.windowRows
      const older = (await guard.run(client => client.fetchAgentTimeline(native.id, {
        direction: 'before', cursor: { epoch, seq: anchor }, limit, wholeTurns: true,
      }))).take()
      const byCall = older.agent ? (await this.parts.tasks.read(guard, older.agent)).byCall : new Map<string, TaskId>()
      return { ...older, byCall }
    })
    if (page.epoch !== epoch || page.staleCursor) {
      throw new ProviderFailure('stale', 'The conversation was replaced since the row was read')
    }
    const notes = this.parts.notes.of(native.id, page.agent)
    const rows = new TimelineRows(page.epoch, page.entries, anchor - 1, undefined, stoppedTurns(page.agent), notes)
    rows.link(page.byCall)
    return { rows: publicRows(this.agent, rows), hasEarlier: page.hasOlder }
  }

  /** @param native Read agent.
   * @param input Text to find, and where the search before stopped.
   * @param signal Caller cancellation.
   * @returns Messages of the whole history that contain it.
   */
  async search(native: NativeRef, input: SearchInput, signal: AbortSignal): Promise<SearchPage> {
    const { query, from } = input
    const page = await this.read(native, signal, async (guard) => {
      const request = { agentId: native.id, query, ...(from === undefined ? {} : { cursor: from }) }
      const found = (await guard.run(client => client.searchAgentTimeline(request))).take()
      return { next: found.nextCursor, matches: await this.placed(guard, native.id, found.locations) }
    })
    return { matches: page.matches, ...(page.next === null ? {} : { next: page.next }) }
  }

  /** The daemon names a message by its last source event, and a row stands at its first.
   * @param guard The reading request.
   * @param agentId Read agent.
   * @param locations Messages found, oldest first.
   * @returns The same messages by the place of their rows. One taken out of the history since is left out.
   */
  private async placed(guard: Guard<Client>, agentId: string, locations: TimelineMatches['locations']): Promise<SearchPage['matches']> {
    const messages = { user: 'user_message', assistant: 'assistant_message' } as const
    const anchors = new Map<number, number>()
    let window: TimelinePage | undefined
    for (const { seq, role } of locations.toReversed()) {
      const holds = ({ seqStart, seqEnd, item }: TimelineEntry) => item.type === messages[role] && seqStart <= seq && seq <= seqEnd
      if (!window?.entries.some(holds)) {
        window ??= (await guard.run(client => client.fetchAgentTimeline(agentId, { direction: 'tail', limit: 1, wholeTurns: true }))).take()
        const { epoch }: TimelinePage = window
        window = (await guard.run(client => client.fetchAgentTimeline(agentId, {
          direction: 'before', cursor: { epoch, seq: seq + 1 }, limit: this.parts.limits.windowRows, wholeTurns: true,
        }))).take()
      }
      const row = window.entries.find(holds)
      if (row) {
        anchors.set(seq, row.seqStart)
      }
    }
    return locations.flatMap(({ seq, role }) => {
      const order = anchors.get(seq)
      if (order === undefined) {
        return []
      }
      return [{ order, role: role === 'user' ? 'user' as const : 'agent' as const }]
    })
  }

  /** One read of the history. What it answers stays true whatever happens to the connection afterwards. */
  private async read<T>(native: NativeRef, signal: AbortSignal, call: (guard: Guard<Client>) => Promise<T>): Promise<T> {
    const foreign = foreignAgent(native, this.agent, this.instance)
    if (foreign) {
      throw foreign
    }
    return withLease(this.runtime, signal, call, ({ outcome }) => valueOf(outcome))
  }

  private async *frames(native: NativeRef, signal: AbortSignal): AsyncGenerator<Offer<ConversationFrame>> {
    requireOwnAgent(native, this.agent, this.instance)
    for await (const lease of leases(this.runtime, signal)) {
      // While the daemon is unavailable the reader keeps what it has.
      if (!lease) {
        continue
      }
      const scope = AbortSignal.any([signal, lease.lost])
      yield* scoped(this.observe(lease, native.id, scope), scope)
    }
  }

  /** Subscribes before reading the window, so nothing published while it is read is lost. */
  private async *observe(lease: Lease<Client>, agentId: string, scope: AbortSignal): AsyncGenerator<Offer<ConversationFrame>> {
    const guard = new Guard(lease, scope)
    const changes = new UpdateBuffer<Change>()
    const ended = () => scope.aborted
    const observation = guard.use(client => client.observeTimeline([agentId], { signal: scope }))
    const stop = observation.subscribe({
      // The runtime turns off client reconnection and ends the lease on any disconnect, so the first snapshot is the only one.
      snapshot: () => {},
      update: (message) => {
        if (isTimelineMessage(message, agentId)) {
          changes.push(message)
        }
      },
      error: (error) => { changes.push({ type: 'failed', error }) },
    })
    const queue = guard.use(client => client.agentQueue(agentId))
    const leaveQueue = queue.subscribe(() => { changes.push({ type: 'queue' }) })
    // Hints come in bursts, and one read answers all those before it.
    const reading = { isDue: false }
    const hint = () => {
      if (!reading.isDue) {
        reading.isDue = true
        changes.push({ type: 'settings' })
      }
    }
    const started = { tasks: [] as readonly Task[], isDue: false }
    const unwatch = this.parts.options.watch(agentId, hint)
    const leaveUpdates = guard.use(client => client.subscribe((message) => {
      const isOwn = message.type === 'agent_update' && message.agentId === agentId
      // What the daemon offers for the directory may arrive after the conversation was opened.
      if (isOwn || message.type === 'providers_snapshot_update') {
        hint()
      }
    }))
    // The daemon sends the updates of what it offers only to those who ask for them.
    const offers = guard.use(client => client.observeEvents(['providers_snapshot_update', ...taskEvents], { signal: scope }))
    const leaveOffers = offers.subscribe({
      snapshot: () => {},
      update: (message) => {
        if (changesTasks(message, agentId) && !started.isDue) {
          started.isDue = true
          changes.push({ type: 'tasks' })
        }
      },
      error: (error) => { changes.push({ type: 'failed', error }) },
    })
    let hasCommands = false
    try {
      await Promise.all([observation.ready, offers.ready])
      while (!ended()) {
        const { windowRows } = this.parts.limits
        const page = (await guard.run(client => client.fetchAgentTimeline(agentId, { direction: 'tail', limit: windowRows, wholeTurns: true }))).take()
        if (!page.agent) {
          throw new ProviderFailure('not-found', 'The daemon has no such agent')
        }
        const { agent } = page
        for (const request of agent.pendingPermissions) {
          this.parts.notes.add(agentId, request)
        }
        const notes = this.parts.notes.of(agentId, agent)
        const endSeq = page.endCursor?.seq ?? -1
        const rows = new TimelineRows(page.epoch, page.entries, endSeq, agent.activeTurn?.turnId, stoppedTurns(agent), notes)
        const pending = new Map(page.agent.pendingPermissions.map(request => [request.id, request]))
        const waiting = queueOf((await guard.run(() => queue.read())).take())
        const settings = await this.settings(guard, agent)
        const { tasks, byCall } = await this.parts.tasks.read(guard, agent)
        started.tasks = tasks
        rows.link(byCall)
        yield offerFrom<ConversationFrame>(guard, () => ({
          cursor: cursorOf(lease.generation, rows),
          kind: 'baseline',
          page: {
            state: { turn: activeTurn(agent), ...waiting, ...settings, tasks },
            rows: publicRows(this.agent, rows),
            pending: this.asked(
              { agentId, rows, pending, turnId: agent.activeTurn?.turnId, sessionId: agent.persistence?.sessionId }, agent.availableModes,
            ),
            hasEarlier: page.hasOlder,
          },
        }))
        // A stopped agent would be started to answer. The catalog answers for it when the user asks.
        if (!hasCommands && agent.status !== 'closed') {
          hasCommands = true
          void this.parts.commands.ask(guard, { agentId }, launchOf(agent.metadata).pluginIds).then((commands) => {
            changes.push({ type: 'commands', commands })
          }, (error: unknown) => {
            if (!scope.aborted) {
              this.parts.report(error)
            }
          })
        }
        const { activeTurn: running, persistence } = agent
        const known = { agentId, rows, pending, turnId: running?.turnId, sessionId: persistence?.sessionId }
        const view = { ...known, modes: agent.availableModes, queue, settings, reading, hint, started }
        yield* this.apply(changes, view, guard, scope)
      }
    } catch (error) {
      if (!scope.aborted) {
        throw error
      }
    } finally {
      stop()
      leaveQueue()
      unwatch()
      leaveUpdates()
      leaveOffers()
      await Promise.all([observation.release(), offers.release()])
    }
  }

  /** @param guard The reader's connection.
   * @param agent Daemon agent as just read.
   * @returns What can be changed about the Session, what it brings, and how much of its context is used.
   */
  private async settings(
    guard: Guard<Client>, agent: AgentSnapshot,
  ): Promise<Pick<SessionState, 'config' | 'usage'> & Brought> {
    const usage = usageOf(agent.lastUsage)
    const { options, launches } = this.parts
    return { config: await options.read(guard, agent), ...await launches.shown(agent.metadata), ...(usage ? { usage } : {}) }
  }

  /** @param view What is known of the agent.
   * @returns Its open requests, with the calls only the history names.
   */
  private open({ agentId, rows, pending, turnId, sessionId }: Asking): PermissionRequest[] {
    return withCalls(this.agent, { agentId, sessionId, turnId, requests: [...pending.values()], rows: rows.held() }, this.parts.notes)
  }

  /** @param view What is known of the agent.
   * @param modes The agent's modes now.
   * @returns Its open requests as the reader is shown them.
   */
  private asked(view: Asking, modes: AgentSnapshot['availableModes']): Pending[] {
    return this.open(view).map(request => pendingOf(this.agent, request, modes))
  }

  /** @param agentId Followed agent.
   * @param rows What the reader holds.
   * @param request A request just made or answered.
   * @param guard The reader's connection.
   * @yields The row of its call, when something is known of it that the history leaves out.
   */
  private *annotated(
    agentId: string, rows: TimelineRows, request: PermissionRequest, guard: Guard<Client>,
  ): Generator<Offer<ConversationFrame>> {
    const { notes } = this.parts
    const callId = notes.add(agentId, request) ?? callOf(this.agent, request) ?? notes.answeredCall(agentId, request.id) ?? ''
    const note = notes.of(agentId, null).get(callId)
    const held = note && rows.annotate(callId, note)
    const row = held && publicRow(this.agent, rows, held)
    if (row) {
      yield offerFrom<ConversationFrame>(guard, () => ({ cursor: cursorOf(guard.lease.generation, rows), kind: 'upsert', row }))
    }
  }

  /** The history does not say that a turn was stopped, whoever stopped it, so a later reader is told by a mark.
   * @param guard The reader's connection.
   * @param agentId Followed agent.
   * @param turnId Turn that was stopped.
   */
  private async keepEnd(guard: Guard<Client>, agentId: string, turnId: string): Promise<void> {
    try {
      const { metadata } = (await guard.run(client => client.fetchAgent(agentId))).take()?.agent ?? {}
      const marking = guard.write(client => client.setAgentMetadata(agentId, stoppedTurn(metadata, turnId)))
      await marking
    } catch (error) {
      this.parts.report(error)
    }
  }

  /** @yields Frames for each change, until the scope ends or the reader needs a fresh baseline. */
  private async *apply(
    changes: UpdateBuffer<Change>, view: OpenView, guard: Guard<Client>, scope: AbortSignal,
  ): AsyncGenerator<Offer<ConversationFrame>> {
    const { agentId, rows, pending, queue, reading, hint, started } = view
    let shown = JSON.stringify(view.settings)
    let { modes, turnId, sessionId } = view
    const asked = () => this.asked({ agentId, rows, pending, turnId, sessionId }, modes)
    let shownRequests = JSON.stringify(asked())
    const state = (value: SessionState) => offerFrom<ConversationFrame>(guard, () => ({ cursor: cursor(), kind: 'state', state: value }))
    const cursor = () => cursorOf(guard.lease.generation, rows)
    const requests = (): ConversationFrame => {
      const now = asked()
      shownRequests = JSON.stringify(now)
      return { cursor: cursor(), kind: 'pending', requests: now }
    }
    for await (const change of changes.drain(scope)) {
      // A slow reader gets the current window instead of every change it missed.
      if (changes.size > this.parts.limits.backlogLimit) {
        changes.clear()
        return
      }
      if (change.type === 'failed') {
        throw new ProviderFailure('offline', 'The timeline subscription failed', { cause: change.error })
      }
      if (change.type === 'queue') {
        const { data } = queue.getSnapshot()
        if (data) {
          yield state(queueOf(data))
        }
        continue
      }
      if (change.type === 'commands') {
        yield state({ commands: change.commands })
        continue
      }
      if (change.type === 'tasks') {
        started.isDue = false
        const found = (await guard.run(client => client.fetchAgent(agentId))).take()
        const { tasks, byCall } = found ? await this.parts.tasks.read(guard, found.agent) : { tasks: [], byCall: new Map<string, TaskId>() }
        // The daemon repeats an update for each sign of life.
        if (!isDeepStrictEqual(tasks, started.tasks)) {
          started.tasks = tasks
          yield state({ tasks })
        }
        for (const row of rows.link(byCall).map(held => publicRow(this.agent, rows, held)).filter(shown => shown !== undefined)) {
          yield offerFrom<ConversationFrame>(guard, () => ({ cursor: cursor(), kind: 'upsert', row }))
        }
        continue
      }
      if (change.type === 'settings') {
        reading.isDue = false
        const found = (await guard.run(client => client.fetchAgent(agentId))).take()
        const settings = found ? await this.settings(guard, found.agent) : {}
        const offered = found?.agent.availableModes ?? modes
        const hasOtherModes = !isDeepStrictEqual(offered, modes)
        modes = offered
        sessionId = found?.agent.persistence?.sessionId ?? sessionId
        // A request may outlast its turn, such as one to carry out the plan the turn ended with, and another end with it.
        const open = found?.agent.pendingPermissions ?? []
        const hasOtherRequests = !isDeepStrictEqual([...pending.keys()], open.map(({ id }) => id))
        if (found && (hasOtherRequests || (hasOtherModes && open.length > 0))) {
          pending.clear()
          for (const request of open) {
            pending.set(request.id, request)
            this.parts.notes.add(agentId, request)
          }
          yield offerFrom(guard, requests)
        }
        const text = JSON.stringify(settings)
        // Most hints change nothing the user sees.
        if (found && text !== shown) {
          shown = text
          yield state(settings)
        }
        continue
      }
      if (change.type === 'agent.timeline.replacement') {
        return
      }
      if (change.type === 'agent.timeline.rewind') {
        const { epoch, seq, retireFromSeq } = change.payload
        if (epoch !== rows.epoch || seq !== rows.endSeq + 1) {
          return
        }
        const ends = rows.stops()
        const retired = rows.retire(retireFromSeq, seq).map(row => brandString<ItemId>(`${rows.epoch}:${String(row.anchor)}`))
        const remaining = new Set(rows.stops().map(row => row.id))
        for (const id of [...retired, ...ends.map(row => row.id).filter(end => !remaining.has(end))]) {
          yield offerFrom<ConversationFrame>(guard, () => ({ cursor: cursor(), kind: 'retire', id }))
        }
        continue
      }
      const { event, seq, epoch } = change.payload
      if (event.type === 'timeline') {
        // Already in the window read after subscribing.
        if (epoch === rows.epoch && seq !== undefined && seq <= rows.endSeq) {
          continue
        }
        // Another timeline, or a missing event: the daemon's own page is the only safe merge.
        if (epoch !== rows.epoch || seq !== rows.endSeq + 1) {
          return
        }
        const row = publicRow(this.agent, rows, rows.fold(seq, event.item, event.turnId, Date.parse(change.payload.timestamp)))
        // What a stopped turn still wrote goes before its end, as it does in the history.
        for (const upserted of [row, rows.end(event.turnId)].filter(candidate => candidate !== undefined)) {
          yield offerFrom<ConversationFrame>(guard, () => ({ cursor: cursor(), kind: 'upsert', row: upserted }))
        }
        // The call may be the one asked about, or make it unclear which one that is.
        if (event.item.type === 'tool_call' && JSON.stringify(asked()) !== shownRequests) {
          yield offerFrom(guard, requests)
        }
        continue
      }
      // An approved plan changes the mode, and a turn that ended has used more of the context.
      if (event.type === 'permission_resolved' || turnEnds.has(event.type)) {
        hint()
      }
      if (event.type === 'permission_requested') {
        pending.set(event.request.id, event.request)
        yield* this.annotated(agentId, rows, event.request, guard)
        yield offerFrom(guard, requests)
        continue
      }
      const resolved = event.type === 'permission_resolved' ? pending.get(event.requestId) : undefined
      if (resolved && pending.delete(resolved.id)) {
        // The failed call came before this event. A refusal of the daemon's own, such as for a steered turn, is not the user's.
        yield* this.annotated(agentId, rows, resolved, guard)
        yield offerFrom(guard, requests)
        continue
      }
      if (event.type === 'turn_started' && event.turnId !== undefined) {
        ;({ turnId } = event)
        const turn = { id: brandString<TurnId>(event.turnId), startedAt: Date.parse(change.payload.timestamp) }
        yield state({ turn })
      }
      if (turnEnds.has(event.type)) {
        turnId = undefined
        const stop = event.type === 'turn_canceled' ? rows.stop(event.turnId) : undefined
        if (stop) {
          void this.keepEnd(guard, agentId, stop.turn)
          const unfinished = rows.held().filter(({ item, turnId }) => turnId === stop.turn && item.type === 'compaction')
          for (const row of unfinished.map(held => publicRow(this.agent, rows, held)).filter(shown => shown !== undefined)) {
            yield offerFrom<ConversationFrame>(guard, () => ({ cursor: cursor(), kind: 'upsert', row }))
          }
          yield offerFrom<ConversationFrame>(guard, () => ({ cursor: cursor(), kind: 'upsert', row: stop }))
        }
        yield state({ turn: null })
      }
    }
  }
}
