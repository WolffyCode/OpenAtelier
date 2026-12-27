/** An agent's conversations in the private daemon: the newest history window merged with live rows, and the open requests. */
import { setTimeout as delay } from 'node:timers/promises'
import { isDeepStrictEqual } from 'node:util'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { InstanceId, NativeRef } from '@openatelier/agent-contracts/host'
import type {
  Command, ConversationFrame, Cursor, EarlierPage, ItemId, SearchInput, SearchPage, SessionState, Task,
  TaskId, TurnId, Usage,
} from '@openatelier/agent-contracts/public'
import type { Lease, Runtime } from '@openatelier/paseo-runtime'
import { isProviderOf } from '@openatelier/paseo-runtime/supplier-names'
import type { SessionOutboundMessage } from '@getpaseo/protocol/messages'
import type { PaseoAgent, PermissionRequest } from './agent.ts'
import type { WorkspaceFile } from '@openatelier/agent-contracts/public'
import type { AgentSnapshot, PaseoClient as Client, TimelineEntry, TimelineMatches, TimelinePage } from './client.ts'
import { ProviderFailure } from './failure.ts'
import { goalPausedAt, goalShown } from './goals.ts'
import { pendingOf } from './interactions.ts'
import { Guard, leases, type Offer, offerFrom, outlet, scoped, valueOf, withLease } from './leases.ts'
import type { CallNotes } from './call-notes.ts'
import type { PaseoCommands } from './commands.ts'
import { type Brought, launchOf } from './brought.ts'
import { hasArrived } from './moves.ts'
import type { PaseoQueue, QueueState } from './queue.ts'
import type { PaseoLaunches } from './launches.ts'
import type { PaseoOptions } from './options.ts'
import { marked } from './marks.ts'
import type { TurnTimes } from './rows.ts'
import { foreignAgent, requireOwnAgent, stoppedTurn, stoppedTurns } from './sessions.ts'
import { cursorOf, publicRow, publicRows, TimelineRows } from './rows.ts'
import { movesOf, supplierIdOf } from './standing.ts'
import { hasOwnSignIn } from './suppliers.ts'
import { changesTasks, type PaseoTasks, taskEvents } from './tasks.ts'
import { UpdateBuffer } from './update-buffer.ts'

type TimelineMessage = Extract<SessionOutboundMessage, { type: 'agent_stream' | 'agent.timeline.replacement' | 'agent.timeline.rewind' }>
/** A daemon timeline message for this agent, the end of the subscription, or a hint to read again what is beside the history. */
type Change = { readonly type: 'outline'; readonly index: NonNullable<SessionState['promptIndex']> }
  | { readonly type: 'workspace'; readonly diff: NonNullable<SessionState['workspaceDiff']> | null }
  | TimelineMessage | { readonly type: 'failed'; readonly error: unknown } | { readonly type: 'settings' }
  | { readonly type: 'commands'; readonly commands: readonly Command[] } | { readonly type: 'tasks' } | { readonly type: 'queue' }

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
  readonly queue: PaseoQueue
  /** What is known of calls besides the history. */
  readonly notes: CallNotes
  /** Host warning for commands that could not be read: the conversation goes on without them. */
  readonly report: (error: unknown) => void
}

/** Between looks at an agent that is moving. */
const arrivalPollMs = 50

const timingPrefix = 'oa.turnTime.'

/** Timeline pages carry row timestamps, but omit the turn lifecycle events. */
function turnTimes(agent: AgentSnapshot | null): Map<string, TurnTimes> {
  const times = new Map<string, TurnTimes>()
  for (const [key, value] of Object.entries(agent?.metadata ?? {})) {
    if (!key.startsWith(timingPrefix) || !value || typeof value !== 'object' || Array.isArray(value)) continue
    const { startedAt, endedAt } = value
    if (typeof endedAt !== 'number' || !Number.isFinite(endedAt)) continue
    times.set(key.slice(timingPrefix.length), {
      endedAt, ...typeof startedAt === 'number' && Number.isFinite(startedAt) ? { startedAt } : {},
    })
  }
  return times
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

/** What one open conversation holds between changes. */
interface OpenView {
  readonly agentId: string
  readonly rows: TimelineRows
  readonly active: SessionState['turn']
  readonly pending: Map<string, PermissionRequest>
  /** The agent's modes when it was read. */
  readonly modes: AgentSnapshot['availableModes']
  /** The settings the reader has. */
  readonly settings: SessionState
  /** Whether a read of the settings is on its way. */
  readonly reading: { isDue: boolean }
  /** Asks for the settings to be read again. */
  readonly hint: () => void
  /** What waits, as the reader has it, and reads it anew. */
  readonly waiting: QueueState
  readonly readQueue: () => Promise<QueueState>
  /** What the agent has started, as the reader has it, whether a read of it is on its way, and whether its commands were asked for. */
  readonly started: { tasks: readonly Task[]; isDue: boolean; hasCommands: boolean }
}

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
      return { ...older, byCall, serverId: guard.lease.serverId }
    })
    if (page.epoch !== epoch || page.staleCursor) {
      throw new ProviderFailure('stale', 'The conversation was replaced since the row was read')
    }
    const notes = this.parts.notes.of(native.id, page.agent)
    // A page may begin inside a reply that goes on past a command not shown (`passOver`).
    const entries = page.entries.filter(({ seqStart }) => seqStart < anchor)
    const rows = new TimelineRows(page.epoch, entries, anchor - 1, undefined, stoppedTurns(page.agent), notes, turnTimes(page.agent))
    rows.serverId = page.serverId
    rows.metadata = page.agent?.metadata
    rows.isOwnAccount = page.agent === null || hasOwnSignIn(this.agent, supplierIdOf(page.agent))
    rows.moves = page.agent === null ? new Map() : movesOf(this.agent, page.agent)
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
   * @returns The same messages by the place of their rows. One taken out of the history since, or not shown, is left out.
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
      const row = new TimelineRows(window.epoch, window.entries, seq).holding(messages[role], seq)
      if (row) {
        anchors.set(seq, row.anchor)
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

  /** Read the checkout of the agent, without accepting a directory from the browser.
   * @param native Agent of the open Session.
   * @param signal Caller cancellation.
   * @returns Changed files and their patches.
   */
  workspaceFiles(native: NativeRef, signal: AbortSignal): Promise<readonly WorkspaceFile[]> {
    return this.read(native, signal, async (guard) => {
      const found = (await guard.run(client => client.fetchAgent(native.id))).take()
      if (!found?.agent.workspaceId) throw new ProviderFailure('not-found', 'The workspace is no longer available')
      const result = (await guard.run(client => client.getCheckoutDiff(found.agent.cwd, { mode: 'uncommitted' }))).take()
      if (result.error || result.diffTooLarge) throw new ProviderFailure('invalid', result.error?.message ?? 'The diff is too large')
      const prefix = { add: '+', remove: '-', context: ' ' } as const
      return result.files.map(({ path, additions, deletions, hunks, status, isNew, isDeleted }) => ({
        cwd: result.cwd, path, additions, deletions, status: status ?? 'ok', before: !isNew, after: !isDeleted,
        hunks: hunks.map(({ oldStart, oldCount, newStart, newCount, lines }) => ({
          oldStart, oldLines: oldCount, newStart, newLines: newCount,
          lines: lines.flatMap(({ type, content }) => type === 'header' ? [] : [prefix[type] + content]),
        })),
      }))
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
    let leaveWorkspace: (() => Promise<void>) | undefined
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
    // Hints come in bursts, and one read answers all those before it.
    const reading = { isDue: false }
    const hint = () => {
      if (!reading.isDue) {
        reading.isDue = true
        changes.push({ type: 'settings' })
      }
    }
    const started = { tasks: [] as readonly Task[], isDue: false, hasCommands: false }
    const unwatch = this.parts.options.watch(agentId, hint)
    const queue = this.parts.queue.watch(guard, agentId, () => { changes.push({ type: 'queue' }) })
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
    try {
      await Promise.all([observation.ready, offers.ready])
      while (!ended()) {
        const { windowRows } = this.parts.limits
        const page = (await guard.run(client => client.fetchAgentTimeline(agentId, { direction: 'tail', limit: windowRows, wholeTurns: true }))).take()
        if (!page.agent) {
          throw new ProviderFailure('not-found', 'The daemon has no such agent')
        }
        const { agent } = page
        await leaveWorkspace?.()
        leaveWorkspace = undefined
        if (agent.workspaceId) {
          const id = agent.workspaceId
          const watch = guard.use(client => client.observeWorkspaces({ filter: { cwd: agent.cwd }, signal: scope }))
          let changed = false
          const publish = (diff: SessionState['workspaceDiff']) => {
            changed = true
            changes.push({ type: 'workspace', diff: diff ?? null })
          }
          const unsubscribe = watch.subscribe({
            snapshot: () => {},
            update: (message) => {
              if (message.type !== 'workspace_update') return
              const event = message.payload
              if (event.kind === 'upsert' && event.workspace.id === id) publish(event.workspace.diffStat)
              if (event.kind === 'remove' && event.id === id) publish(null)
            },
            error: (error) => { publish(null); this.parts.report(error) },
          })
          leaveWorkspace = async () => {
            changed = true
            unsubscribe()
            await watch.release()
          }
          watch.ready.then(({ entries }) => {
            if (!changed) publish(entries.find(entry => entry.id === id)?.diffStat)
          }).catch((error: unknown) => { if (!scope.aborted && !changed) this.parts.report(error) })
        }
        for (const request of agent.pendingPermissions) {
          this.parts.notes.add(agentId, request)
        }
        const notes = this.parts.notes.of(agentId, agent)
        const endSeq = page.endCursor?.seq ?? -1
        const rows = new TimelineRows(page.epoch, page.entries, endSeq, agent.activeTurn?.turnId,
          stoppedTurns(agent), notes, turnTimes(agent))
        rows.serverId = lease.serverId
        rows.metadata = agent.metadata
        rows.isOwnAccount = hasOwnSignIn(this.agent, supplierIdOf(agent))
        rows.moves = movesOf(this.agent, agent)
        const pending = new Map(page.agent.pendingPermissions.map(request => [request.id, request]))
        const settings = await this.settings(guard, agent)
        const { tasks, byCall } = await this.parts.tasks.read(guard, agent)
        started.tasks = tasks
        rows.link(byCall)
        const waiting = await queue.read()
        yield offerFrom<ConversationFrame>(guard, () => ({
          cursor: cursorOf(lease.generation, rows),
          kind: 'baseline',
          page: {
            state: { turn: activeTurn(agent), ...settings, tasks, ...waiting },
            rows: publicRows(this.agent, rows),
            pending: [...pending.values()].map(request => pendingOf(this.agent, request, agent.availableModes)),
            hasEarlier: page.hasOlder,
          },
        }))
        // The first page must not wait for a scan of the whole conversation.
        if (page.hasOlder) {
          void guard.run(client => client.listAgentTimelinePrompts(agentId)).then((result) => {
            if (scope.aborted) return
            const { epoch, prompts, error } = result.take()
            if (!error && epoch === page.epoch) changes.push({ type: 'outline', index: { epoch, prompts } })
          }).catch((error: unknown) => {
            if (!scope.aborted) this.parts.report(error)
          })
        }
        this.askCommands(guard, agent, { changes, started, scope })
        const view = {
          agentId, rows, active: activeTurn(agent), pending, modes: agent.availableModes, settings, reading, hint,
          started, waiting, readQueue: queue.read,
        }
        yield* this.apply(changes, view, guard, scope)
      }
    } catch (error) {
      if (!scope.aborted) {
        throw error
      }
    } finally {
      stop()
      unwatch()
      queue.leave()
      leaveUpdates()
      leaveOffers()
      await Promise.all([observation.release(), offers.release(), leaveWorkspace?.()])
    }
  }

  /** Has the commands of a Session read, once for each reader. A stopped agent would be started to answer, so the catalog answers
   * for it when the user asks. One with a command of its connection's own is only known to run while it works on a turn.
   * @param guard The reader's connection.
   * @param agent Daemon agent as just read.
   * @param reader Where the answer goes.
   */
  private askCommands(
    guard: Guard<Client>, agent: AgentSnapshot,
    { changes, started, scope }: { readonly changes: UpdateBuffer<Change>; readonly started: OpenView['started']; readonly scope: AbortSignal },
  ): void {
    const isLaunched = this.agent.suppliers.find(({ id }) => id === supplierIdOf(agent))?.command !== undefined
    const isUp = isLaunched ? agent.status === 'running' : agent.status !== 'closed'
    if (started.hasCommands || !isUp) {
      return
    }
    started.hasCommands = true
    void this.parts.commands.ask(guard, { agentId: agent.id }, launchOf(agent.metadata).pluginIds).then((commands) => {
      changes.push({ type: 'commands', commands })
    }, (error: unknown) => {
      if (!scope.aborted) {
        this.parts.report(error)
      }
    })
  }

  /** @param guard The reader's connection.
   * @param agent Daemon agent as just read.
   * @returns What can be changed about the Session, what it brings, and how much of its context is used.
   */
  private async settings(
    guard: Guard<Client>, agent: AgentSnapshot,
  ): Promise<Pick<SessionState, 'config' | 'usage' | 'modeWaits' | 'goalPausedAt' | 'goal'> & Brought> {
    const usage = usageOf(agent.lastUsage)
    const { options, launches } = this.parts
    const goal = this.agent.goals === undefined
      ? {}
      : { goalPausedAt: goalPausedAt(agent.metadata), goal: goalShown(this.agent, agent.metadata) }
    const modeWaits = options.modeWaits(agent)
    const config = await options.read(guard, agent)
    return { modeWaits, config, ...await launches.shown(agent), ...(usage ? { usage } : {}), ...goal }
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
    const callId = this.parts.notes.add(agentId, request) ?? this.agent.callIn(request) ?? ''
    const note = this.parts.notes.of(agentId, null).get(callId)
    const held = note && rows.annotate(callId, note)
    const row = held && publicRow(this.agent, rows, held)
    if (row) {
      yield offerFrom<ConversationFrame>(guard, () => ({ cursor: cursorOf(guard.lease.generation, rows), kind: 'upsert', row }))
    }
  }

  /** The mark of a move is told before the agent has moved, and what the agent remembers of it only shows then. With another
   * agent's provider the conversation is not told of here any more: the directory follows it there.
   * @param guard The reader's connection.
   * @param agentId Followed agent.
   * @param provider The daemon's provider it goes to.
   * @param scope Ends the wait.
   * @returns Settles once the conversation can be read anew here, or with the scope.
   */
  private async arrived(guard: Guard<Client>, agentId: string, provider: string, scope: AbortSignal): Promise<void> {
    const isHere = isProviderOf(this.agent.provider, provider)
    while (!scope.aborted) {
      const found = isHere ? (await guard.run(client => client.fetchAgent(agentId))).take() : undefined
      if (found?.agent.provider === provider && !hasArrived(found.agent)) return
      await delay(arrivalPollMs, undefined, { signal: scope }).catch(() => { /* The scope ended, which the loop sees. */ })
    }
  }

  /** Keep lifecycle facts omitted by the daemon’s projected history.
   * @param guard The reader's connection.
   * @param agentId Followed agent.
   * @param turnId Turn that ended.
   * @param times Observed boundaries.
   * @param stopped Whether the user stopped it.
   */
  private async keepEnd(guard: Guard<Client>, agentId: string, turnId: string, times: TurnTimes, stopped: boolean): Promise<void> {
    try {
      const { metadata } = (await guard.run(client => client.fetchAgent(agentId))).take()?.agent ?? {}
      const changes = {
        ...marked(metadata, timingPrefix, turnId, { ...times }),
        ...stopped ? stoppedTurn(metadata, turnId) : {},
      }
      await guard.write(client => client.setAgentMetadata(agentId, changes))
    } catch (error) {
      // A lost connection explains it, most often the Host's own stop right after the turn.
      if (!guard.lease.lost.aborted) this.parts.report(error)
    }
  }

  /** @yields Frames for each change, until the scope ends or the reader needs a fresh baseline. */
  private async *apply(
    changes: UpdateBuffer<Change>, view: OpenView, guard: Guard<Client>, scope: AbortSignal,
  ): AsyncGenerator<Offer<ConversationFrame>> {
    const { agentId, rows, pending, reading, hint, started } = view
    let active = view.active
    let shown = JSON.stringify(view.settings)
    let { modes, waiting } = view
    const state = (value: SessionState) => offerFrom<ConversationFrame>(guard, () => ({ cursor: cursor(), kind: 'state', state: value }))
    const cursor = () => cursorOf(guard.lease.generation, rows)
    const requests = (): ConversationFrame => ({
      cursor: cursor(), kind: 'pending', requests: [...pending.values()].map(request => pendingOf(this.agent, request, modes)),
    })
    for await (const change of changes.drain(scope)) {
      // A slow reader gets the current window instead of every change it missed.
      if (changes.size > this.parts.limits.backlogLimit) {
        changes.clear()
        return
      }
      if (change.type === 'failed') {
        throw new ProviderFailure('offline', 'The timeline subscription failed', { cause: change.error })
      }
      if (change.type === 'outline') {
        if (change.index.epoch === rows.epoch) yield state({ promptIndex: change.index })
        continue
      }
      if (change.type === 'workspace') {
        yield state({ workspaceDiff: change.diff })
        continue
      }
      if (change.type === 'queue') {
        const now = await view.readQueue()
        if (!isDeepStrictEqual(now, waiting)) {
          waiting = now
          yield state(now)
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
        if (found) {
          this.askCommands(guard, found.agent, { changes, started, scope })
          rows.isOwnAccount = hasOwnSignIn(this.agent, supplierIdOf(found.agent))
        }
        const offered = found?.agent.availableModes ?? modes
        const hasOtherModes = !isDeepStrictEqual(offered, modes)
        modes = offered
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
        const ends = rows.ends()
        const retired = rows.retire(retireFromSeq, seq).map(row => brandString<ItemId>(`${rows.epoch}:${String(row.anchor)}`))
        const remaining = new Set(rows.ends().map(row => row.id))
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
        if (event.item.type === 'provider_switch') {
          await this.arrived(guard, agentId, event.item.toProvider, scope)
          return
        }
        // What is told of goes with it (`TimelineRows.isUnasked`).
        if (event.item.type === 'user_message' && rows.isUnasked()) {
          return
        }
        if (rows.passOver(seq, event.item, event.turnId)) {
          continue
        }
        const held = rows.fold(seq, event.item, event.turnId, Date.parse(change.payload.timestamp))
        const row = publicRow(this.agent, rows, held)
        // What a stopped turn still wrote goes before its end, as it does in the history.
        for (const upserted of [row, rows.end(held.turnId)].filter(candidate => candidate !== undefined)) {
          yield offerFrom<ConversationFrame>(guard, () => ({ cursor: cursor(), kind: 'upsert', row: upserted }))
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
        const startedAt = Date.parse(change.payload.timestamp)
        active = { id: brandString<TurnId>(event.turnId), ...Number.isFinite(startedAt) ? { startedAt } : {} }
        yield state({ turn: active })
      }
      if (event.type === 'turn_completed' || event.type === 'turn_canceled' || event.type === 'turn_failed') {
        const id = event.turnId ?? active?.id ?? rows.held().at(-1)?.turnId
        const endedAt = Date.parse(change.payload.timestamp)
        const stopped = event.type === 'turn_canceled'
        if (id !== undefined && Number.isFinite(endedAt)) {
          const times = { endedAt, ...active?.id === id && active.startedAt !== undefined ? { startedAt: active.startedAt } : {} }
          rows.times.set(id, times)
          void this.keepEnd(guard, agentId, id, times, stopped)
        }
        const metrics = event.type === 'turn_completed' ? event.metrics : []
        const end = stopped ? rows.stop(id) : rows.complete(id, metrics)
        if (end && stopped) {
          const unfinished = rows.held().filter(({ item, turnId }) => turnId === end.turn && item.type === 'compaction')
          for (const row of unfinished.map(held => publicRow(this.agent, rows, held)).filter(shown => shown !== undefined)) {
            yield offerFrom<ConversationFrame>(guard, () => ({ cursor: cursor(), kind: 'upsert', row }))
          }
        }
        if (end) yield offerFrom<ConversationFrame>(guard, () => ({ cursor: cursor(), kind: 'upsert', row: end }))
        active = null
        yield state({ turn: null })
      }
    }
  }
}
