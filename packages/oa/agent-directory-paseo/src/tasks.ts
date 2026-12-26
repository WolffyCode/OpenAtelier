/** Subagents and background commands of an agent: the list beside its conversation, a subagent's own rows, and stopping one. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { InstanceId, NativeRef } from '@openatelier/agent-contracts/host'
import type { ConversationFrame, ConversationItem, ItemId, Row, Task, TaskId, TurnId } from '@openatelier/agent-contracts/public'
import type { Lease, Runtime } from '@openatelier/paseo-runtime'
import type { SessionOutboundMessage } from '@getpaseo/protocol/messages'
import type { PaseoAgent } from './agent.ts'
import type { AgentSnapshot, BackgroundItem, PaseoClient as Client, Subagent, SubagentPage } from './client.ts'
import { delivered, ProviderFailure } from './failure.ts'
import { Guard, leases, type Offer, offerFrom, outlet, scoped, valueOf, withLease } from './leases.ts'
import { cursorOf, publicRow, publicRows, TimelineRows, turnEndOffset } from './rows.ts'
import { requireOwnAgent } from './sessions.ts'
import { UpdateBuffer } from './update-buffer.ts'

/** Events that change what an agent has started. */
export const taskEvents = ['agent.provider_subagents.update', 'agent.background_work.update'] as const

type SubagentUpdate = Extract<SessionOutboundMessage, { type: 'agent.provider_subagents.update' }>['payload']
type Change = SubagentUpdate | { readonly kind: 'failed'; readonly error: unknown }

const subagentPrefix = 'subagent:'
const commandPrefix = 'command:'
const noInventory = 'Background work inventory is unavailable'
const statuses: Record<Subagent['status'], Task['status']> = {
  running: 'running', completed: 'completed', failed: 'failed', canceled: 'stopped',
}

/** @param id A subagent of the daemon.
 * @returns The task it is.
 */
function subagentTask(id: string): TaskId {
  return brandString<TaskId>(subagentPrefix + id)
}

/** @param id A task.
 * @param prefix The kind it should be.
 * @returns The daemon's id of it.
 * @throws When it is of another kind.
 */
function idOf(id: TaskId, prefix: string): string {
  if (!id.startsWith(prefix)) {
    throw new ProviderFailure('unsupported', 'The task is of another kind')
  }
  return id.slice(prefix.length)
}

/** @param text What a subagent is to do. Codex gives it no name, and tells the whole message as its description.
 * @returns Its first line.
 */
function firstLine(text: string): string {
  return text.trimStart().split(/\r?\n/u, 1)[0] ?? ''
}

/** @param subagent A subagent as the daemon describes it.
 * @returns It as the reader sees it.
 */
function subagentEntry({ id, parentSubagentId, title, subtitle, description, status, createdAt, updatedAt }: Subagent): Task {
  return {
    id: subagentTask(id), kind: 'subagent', status: statuses[status],
    ...(parentSubagentId == null ? {} : { parentId: subagentTask(parentSubagentId) }),
    title: firstLine(description ?? title ?? ''), detail: subtitle ?? title ?? '',
    startedAt: Date.parse(createdAt), ...(status === 'running' ? {} : { endedAt: Date.parse(updatedAt) }),
    actions: status === 'running' ? ['follow-task'] : ['follow-task', 'archive-task'],
  }
}

/** How a subagent's work ended, by its status. The daemon tells nothing of why one failed. */
const endings: Record<Exclude<Subagent['status'], 'running'>, ConversationItem> = {
  completed: { kind: 'turn-end', reason: 'end_turn' },
  canceled: { kind: 'turn-end', reason: 'cancelled' },
  failed: { kind: 'error', code: 'turn-failed', message: '' },
}

/** The daemon tells the end of a subagent's work only by its status, and when that was by its last change.
 * @param subagent The subagent as the daemon describes it now.
 * @param rows What it said and did.
 * @returns The end of its one turn, right after its last row, or undefined while it works.
 */
function endOf({ id, status, updatedAt }: Pick<Subagent, 'id' | 'status' | 'updatedAt'>, rows: TimelineRows): Row | undefined {
  if (status === 'running') {
    return undefined
  }
  const at = Date.parse(updatedAt)
  return {
    id: brandString<ItemId>(`${rows.epoch}:${id}:end`), turn: brandString<TurnId>(id), order: rows.endSeq + turnEndOffset,
    startedAt: at, endedAt: at, item: endings[status],
  }
}

/** @param item A command the agent left running.
 * @returns It as the reader sees it. The daemon gives none of its output.
 */
function commandEntry({ id, description, command, startedAt, canStop, stopToken }: BackgroundItem): Task {
  return {
    id: brandString<TaskId>(commandPrefix + id), kind: 'command', title: description ?? command ?? '',
    detail: description == null ? '' : command ?? '', status: 'running',
    startedAt: Date.parse(startedAt), actions: canStop === true && stopToken !== undefined ? ['stop-task'] : [],
  }
}

/** What an agent has started. */
export interface TaskList {
  readonly tasks: readonly Task[]
  /** The task each call started, by call. */
  readonly byCall: ReadonlyMap<string, TaskId>
}

/** @param message Any daemon message.
 * @param agentId Followed agent.
 * @returns Whether it changes the list of what that agent started.
 */
export function changesTasks(message: SessionOutboundMessage, agentId: string): boolean {
  if (message.type === 'agent.background_work.update') {
    return message.payload.agentId === agentId
  }
  if (message.type !== 'agent.provider_subagents.update') {
    return false
  }
  const { payload } = message
  return payload.kind !== 'timeline' && subjectOf(payload).parent === agentId
}

/** @param update Change of a subagent.
 * @returns The subagent it is about.
 */
function subjectOf(update: SubagentUpdate): { readonly parent: string; readonly id: string } {
  return update.kind === 'upsert'
    ? { parent: update.subagent.parentAgentId, id: update.subagent.id }
    : { parent: update.parentAgentId, id: update.subagentId }
}

/** What the agents of one installation have started. */
export class PaseoTasks {
  /** @param runtime Shared private daemon.
   * @param instance Installation that owns the agents.
   * @param agent The agent served.
   * @param limits How much of a subagent's conversation one reader holds.
   */
  constructor(
    private readonly runtime: Runtime<Client>,
    private readonly instance: InstanceId,
    private readonly agent: PaseoAgent,
    private readonly limits: { readonly windowRows: number; readonly backlogLimit: number },
  ) {}

  /** @param guard The reading request.
   * @param agent Daemon agent as just read.
   * @returns Everything it has started, the earliest first.
   */
  async read(guard: Guard<Client>, agent: Pick<AgentSnapshot, 'id' | 'backgroundWork'>): Promise<TaskList> {
    const { subagents } = (await guard.run(client => client.listProviderSubagents(agent.id))).take()
    const commands = agent.backgroundWork ? await this.commandsOf(guard, agent.id) : []
    const tasks = [...subagents.map(subagentEntry), ...commands.map(commandEntry)]
    return {
      tasks: tasks.sort((a, b) => (a.startedAt ?? 0) - (b.startedAt ?? 0)),
      byCall: new Map(subagents.flatMap(({ id, toolCallId }) => (toolCallId === null ? [] : [[toolCallId, subagentTask(id)] as const]))),
    }
  }

  /** @param guard The reading request.
   * @param agentId Daemon agent.
   * @returns The commands it left running.
   */
  private async commandsOf(guard: Guard<Client>, agentId: string): Promise<BackgroundItem[]> {
    const listed = await guard.run(client => client.listAgentBackgroundWork(agentId).catch((error: unknown) => {
      // The daemon has no list before the agent's process reports one, nor after it ended, and says so by failing.
      if (error instanceof Error && error.message === noInventory) {
        return []
      }
      throw error
    }))
    return listed.take()
  }

  /** @param native Agent that started it.
   * @param taskId A background command.
   * @param signal Caller cancellation before the request is sent.
   */
  async stop(native: NativeRef, taskId: TaskId, signal: AbortSignal): Promise<void> {
    const id = idOf(taskId, commandPrefix)
    await this.change(native, signal, async (guard) => {
      const items = await this.commandsOf(guard, native.id)
      const item = items.find(candidate => candidate.id === id)
      if (!item) {
        throw new ProviderFailure('stale', 'The command has ended')
      }
      if (item.canStop !== true || item.stopToken === undefined) {
        throw new ProviderFailure('unsupported', 'The command cannot be stopped')
      }
      return client => client.stopAgentBackgroundWork(native.id, item)
    })
  }

  /** @param native Agent that started them.
   * @param taskIds Finished subagents.
   * @param signal Caller cancellation before the request is sent.
   * @returns Those that were left, as they run again.
   */
  async archive(native: NativeRef, taskIds: readonly TaskId[], signal: AbortSignal): Promise<TaskId[]> {
    const subagentIds = taskIds.map(id => idOf(id, subagentPrefix))
    // Without any named the daemon would put all of them away.
    if (subagentIds.length === 0) return []
    return this.change(native, signal, () => Promise.resolve(async (client) => {
      const { skippedIds } = await client.archiveProviderSubagents(native.id, { subagentIds })
      return skippedIds.map(subagentTask)
    }))
  }

  /** @param native Agent that started it.
   * @param taskId A subagent.
   * @param signal Ends the stream.
   * @returns Its conversation: a baseline per connection, then its rows as they change.
   */
  follow(native: NativeRef, taskId: TaskId, signal: AbortSignal): AsyncIterableIterator<ConversationFrame> {
    return outlet(this.frames(native, taskId, signal))
  }

  private async *frames(native: NativeRef, taskId: TaskId, signal: AbortSignal): AsyncGenerator<Offer<ConversationFrame>> {
    requireOwnAgent(native, this.agent, this.instance)
    const id = idOf(taskId, subagentPrefix)
    for await (const lease of leases(this.runtime, signal)) {
      // While the daemon is unavailable the reader keeps what it has.
      if (lease) {
        const scope = AbortSignal.any([signal, lease.lost])
        yield* scoped(this.observe(lease, native.id, id, scope), scope)
      }
    }
  }

  /** Subscribes before reading, so nothing published while it is read is lost. */
  private async *observe(lease: Lease<Client>, parent: string, id: string, scope: AbortSignal): AsyncGenerator<Offer<ConversationFrame>> {
    const guard = new Guard(lease, scope)
    const changes = new UpdateBuffer<Change>()
    const ended = () => scope.aborted
    const events = guard.use(client => client.observeEvents([...taskEvents], { signal: scope }))
    const stop = events.subscribe({
      snapshot: () => {},
      update: (message) => {
        const update = message.type === 'agent.provider_subagents.update' ? message.payload : undefined
        const subject = update && subjectOf(update)
        if (update && subject?.parent === parent && subject.id === id) {
          changes.push(update)
        }
      },
      error: (error) => { changes.push({ kind: 'failed', error }) },
    })
    try {
      await events.ready
      while (!ended()) {
        const { windowRows: limit } = this.limits
        const page = (await guard.run(client => client.fetchProviderSubagentTimeline(parent, id, { direction: 'tail', limit }))).take()
        yield* this.window(page, id, changes, guard, scope)
      }
    } catch (error) {
      if (!scope.aborted) {
        throw error
      }
    } finally {
      stop()
      await events.release()
    }
  }

  /** @yields The window just read and the changes after it, until the scope ends or the reader needs a fresh window. */
  private async *window(
    page: SubagentPage, id: string, changes: UpdateBuffer<Change>, guard: Guard<Client>, scope: AbortSignal,
  ): AsyncGenerator<Offer<ConversationFrame>> {
    // The daemon tells no turns of a subagent, so its whole work is one.
    const turn = { id: brandString<TurnId>(id) }
    const isRunning = page.descriptor?.status === 'running'
    const entries = page.rows.map(({ item, timestamp, seq, seqStart = seq, seqEnd = seq }) => (
      { item, timestamp, seqStart, seqEnd, turnId: turn.id }
    ))
    const rows = new TimelineRows(page.epoch, entries, page.window.maxSeq, isRunning ? turn.id : undefined)
    const cursor = () => cursorOf(guard.lease.generation, rows)
    const end = page.descriptor && endOf(page.descriptor, rows)
    yield offerFrom<ConversationFrame>(guard, () => ({
      cursor: cursor(), kind: 'baseline',
      page: {
        state: { turn: isRunning ? turn : null }, rows: [...publicRows(this.agent, rows), ...end ? [end] : []], pending: [],
        // What came before the window cannot be asked for, so nothing is offered.
        hasEarlier: false,
      },
    }))
    for await (const change of changes.drain(scope)) {
      if (changes.size > this.limits.backlogLimit) {
        changes.clear()
        return
      }
      if (change.kind === 'failed') {
        throw new ProviderFailure('offline', 'The subscription failed', { cause: change.error })
      }
      if (change.kind === 'remove') {
        throw new ProviderFailure('not-found', 'The subagent is no longer in the history')
      }
      if (change.kind === 'upsert') {
        const state = { turn: change.subagent.status === 'running' ? turn : null }
        const row = endOf(change.subagent, rows)
        if (row) {
          yield offerFrom<ConversationFrame>(guard, () => ({ cursor: cursor(), kind: 'upsert', row }))
        }
        yield offerFrom<ConversationFrame>(guard, () => ({ cursor: cursor(), kind: 'state', state }))
        continue
      }
      const { epoch, seq, item, timestamp } = change
      if (epoch === rows.epoch && seq <= rows.endSeq) {
        continue
      }
      if (epoch !== rows.epoch || seq !== rows.endSeq + 1) {
        return
      }
      const row = publicRow(this.agent, rows, rows.fold(seq, item, turn.id, Date.parse(timestamp)))
      if (row) {
        yield offerFrom<ConversationFrame>(guard, () => ({ cursor: cursor(), kind: 'upsert', row }))
      }
    }
  }

  /** @param native Agent whose task changes.
   * @param signal Caller cancellation before the request is sent.
   * @param prepare Checks the task and gives the request to send.
   * @returns What the request came to.
   */
  private async change<T>(
    native: NativeRef, signal: AbortSignal, prepare: (guard: Guard<Client>) => Promise<(client: Client) => Promise<T>>,
  ): Promise<T> {
    requireOwnAgent(native, this.agent, this.instance)
    return withLease(this.runtime, signal, async (guard) => {
      const request = await prepare(guard)
      const changing = guard.write(request)
      try {
        return await changing
      } catch (error) {
        throw delivered(error)
      }
    }, ({ outcome }) => valueOf(outcome))
  }
}
