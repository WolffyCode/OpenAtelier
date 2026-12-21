/** An agent's conversations in the private daemon: the newest history window merged with live rows, and the open requests. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { InstanceId, NativeRef } from '@openatelier/agent-contracts/host'
import type {
  ConversationFrame, ConversationItem, Cursor, EarlierPage, FailureCode, ItemId, MessageId, PublicUpdate, Row, SearchInput, SearchPage,
  SessionState, ToolOutput, TurnId,
} from '@openatelier/agent-contracts/public'
import type { Lease, Runtime } from '@openatelier/paseo-runtime'
import type { SessionOutboundMessage } from '@getpaseo/protocol/messages'
import type { PaseoAgent, PermissionRequest } from './agent.ts'
import type { AgentSnapshot, PaseoClient as Client, TimelineEntry } from './client.ts'
import { ProviderFailure } from './failure.ts'
import { pendingOf, toolDetail } from './interactions.ts'
import { Guard, leases, type Offer, offerFrom, outlet, scoped, valueOf, withLease } from './leases.ts'
import { callOf, type Refusals } from './refusals.ts'
import { foreignAgent, requireOwnAgent, stoppedTurns } from './sessions.ts'
import { UpdateBuffer } from './update-buffer.ts'

type Item = TimelineEntry['item']
type ToolCall = Extract<Item, { type: 'tool_call' }>
type ToolDetail = ToolCall['detail']
type ToolUpdate = Extract<PublicUpdate, { toolCallId: string }>
type PlanEntry = Extract<PublicUpdate, { sessionUpdate: 'plan' }>['entries'][number]
type TimelineMessage = Extract<SessionOutboundMessage, { type: 'agent_stream' | 'agent.timeline.replacement' | 'agent.timeline.rewind' }>
/** A daemon timeline message for this agent, or the end of the subscription. */
type Change = TimelineMessage | { readonly type: 'failed'; readonly error: unknown }

/** How much of a conversation one reader holds. Set by the deployment (§5.2). */
export interface TimelineLimits {
  /** Rows of the newest whole turns sent in a baseline. */
  readonly windowRows: number
  /** Live changes a reader may fall behind by before it gets a fresh baseline instead. */
  readonly backlogLimit: number
}

/** Shell output beyond this is cut from the front. Approval material is never cut. */
const outputTailChars = 4000
const toolKinds: Record<ToolDetail['type'], ToolUpdate['kind']> = {
  shell: 'execute', read: 'read', edit: 'edit', write: 'edit', search: 'search', fetch: 'fetch',
  worktree_setup: 'other', sub_agent: 'other', plain_text: 'other', plan: 'other', unknown: 'other',
}
const toolStatuses: Record<ToolCall['status'], ToolUpdate['status']> = {
  running: 'in_progress', completed: 'completed', failed: 'failed', canceled: 'failed',
}
const turnEnds = new Set(['turn_completed', 'turn_failed', 'turn_canceled'])

/** @param call Daemon tool call.
 * @param isRefused Whether the user refused it.
 * @returns The tool row's update, with the output tail and the outcome where the daemon reports one.
 */
function toolUpdate(call: ToolCall, isRefused: boolean): ToolUpdate {
  const output = toolOutput(call.detail)
  const error = call.status === 'failed' ? errorText(call.error) : undefined
  return {
    sessionUpdate: 'tool_call',
    toolCallId: call.callId,
    name: call.name,
    kind: toolKinds[call.detail.type],
    status: toolStatuses[call.status],
    detail: toolDetail(call, call.detail),
    ...(output === undefined ? {} : { output }),
    ...(error === undefined ? {} : { error }),
    ...(call.status === 'canceled' ? { outcome: 'cancelled' } : {}),
    ...(call.status === 'failed' && isRefused ? { outcome: 'denied' } : {}),
  }
}

/** @param text What a tool printed.
 * @returns Its end, marked when the start was cut.
 */
function tail(text: string): Pick<ToolOutput, 'text' | 'truncated'> {
  return { text: text.slice(-outputTailChars), truncated: text.length > outputTailChars }
}

/** @param detail Daemon tool detail.
 * @returns What the tool gave back, or undefined while it has given nothing.
 */
function toolOutput(detail: ToolDetail): ToolOutput | undefined {
  switch (detail.type) {
    case 'shell': {
      if (detail.output === undefined && detail.exitCode == null) {
        return undefined
      }
      return { ...tail(detail.output ?? ''), ...(detail.exitCode == null ? {} : { exitCode: detail.exitCode }), links: [] }
    }
    case 'read':
      return detail.content === undefined ? undefined : { ...tail(detail.content), links: [] }
    case 'search': {
      const links = (detail.webResults ?? []).map(({ title, url }) => ({ type: 'resource_link' as const, uri: url, name: title }))
      const text = detail.content ?? detail.filePaths?.join('\n')
      return text === undefined && links.length === 0 ? undefined : { ...tail(text ?? ''), links }
    }
    case 'fetch':
      return detail.result === undefined ? undefined : { ...tail(detail.result), links: [] }
    case 'sub_agent':
      return detail.log === undefined || detail.log === '' ? undefined : { ...tail(detail.log), links: [] }
    case 'unknown': {
      if (detail.output == null) {
        return undefined
      }
      const text = typeof detail.output === 'string' ? detail.output : JSON.stringify(detail.output, null, 2)
      return { ...tail(text), links: [] }
    }
    default:
      return undefined
  }
}

/** @param error What the daemon keeps of a failed call: a text, an error, or the tool's own result.
 * @returns Its text.
 */
function errorText(error: unknown): string {
  if (typeof error === 'string') {
    return error
  }
  const fields: { readonly message?: unknown; readonly content?: unknown } = typeof error === 'object' && error !== null ? error : {}
  const text = fields.message ?? fields.content
  return typeof text === 'string' ? text : JSON.stringify(error)
}

/** @param task Daemon to-do item.
 * @returns The plan entry. The daemon gives no priority, so every entry is medium.
 */
function planEntry(task: Extract<Item, { type: 'todo' }>['items'][number]): PlanEntry {
  const status = task.status ?? (task.completed ? 'completed' : 'pending')
  return { content: task.text, priority: 'medium', status }
}

/** A turn the model or provider ended with an error. Whether it can be retried is the row's own business. */
const TURN_FAILED_CODE: FailureCode = 'turn-failed'

/** @param item Merged daemon row.
 * @param rowId Fallback id for rows without a daemon message id.
 * @param refused Calls the user refused.
 * @returns What the user sees, or undefined for rows that are not part of the conversation shown here.
 */
export function conversationItem(item: Item, rowId: string, refused: ReadonlySet<string> = new Set()): ConversationItem | undefined {
  const text = (sessionUpdate: 'user_message_chunk' | 'agent_message_chunk' | 'agent_thought_chunk', body: string, id: string | undefined): ConversationItem => ({
    kind: 'update', update: { sessionUpdate, content: { type: 'text', text: body }, messageId: brandString<MessageId>(id ?? rowId) },
  })
  switch (item.type) {
    case 'user_message':
      // The directory's message id is what this provider sent as the client id.
      return text('user_message_chunk', item.text, item.clientMessageId ?? item.messageId)
    case 'assistant_message':
      return text('agent_message_chunk', item.text, item.messageId)
    case 'reasoning':
      return text('agent_thought_chunk', item.text, undefined)
    case 'tool_call':
      return { kind: 'update', update: toolUpdate(item, refused.has(item.callId)) }
    case 'todo':
      return { kind: 'update', update: { sessionUpdate: 'plan', entries: item.items.map(planEntry) } }
    case 'error':
      return { kind: 'error', code: TURN_FAILED_CODE, message: item.message }
    case 'compaction':
      return {
        kind: 'update',
        update: {
          sessionUpdate: 'compaction_update', compactionId: rowId, status: item.status === 'loading' ? 'in_progress' : 'completed',
          ...(item.trigger === undefined ? {} : { trigger: item.trigger }),
          ...(item.preTokens === undefined ? {} : { tokensBefore: item.preTokens }),
        },
      }
    case 'notification':
      return { kind: 'update', update: { sessionUpdate: 'notice', severity: item.level, title: item.message } }
    default:
      return undefined
  }
}

/** A row held for one reader, anchored at its first source event. */
interface HeldRow {
  readonly anchor: number
  seqEnd: number
  readonly turnId: string | undefined
  /** When its first event was recorded. Unknown for a row the daemon already merged. */
  readonly startedAt: number | undefined
  /** When it stopped changing. */
  endedAt: number | undefined
  item: Item
}

/** Puts the end of a turn between the turn's last row and the next event, which has a whole number. */
const turnEndOffset = 0.5

/** @param existing Earlier state of a tool call.
 * @param incoming Later state of it.
 * @returns The merged call, as the daemon merges it (timeline-projection mergeToolCallItems).
 */
function mergeToolCall(existing: ToolCall, incoming: ToolCall): ToolCall {
  const isUnknown = (detail: ToolDetail) => detail.type === 'unknown'
  const detail = isUnknown(incoming.detail) && !isUnknown(existing.detail) ? existing.detail : incoming.detail
  const merged = { ...existing, ...incoming, detail }
  if (existing.metadata || incoming.metadata) {
    merged.metadata = { ...existing.metadata, ...incoming.metadata }
  }
  return merged
}

/** @param previous Row a chunk may continue.
 * @param item The chunk.
 * @param turnId The chunk's turn.
 * @returns Whether it continues the same reply (assistant-message continuesAssistantMessage).
 */
function continuesReply(previous: HeldRow, item: Item, turnId: string | undefined): boolean {
  return previous.item.type === 'assistant_message' && item.type === 'assistant_message' && previous.turnId === turnId
    && (item.messageId === undefined || item.messageId === previous.item.messageId)
}

/**
 * The rows one reader holds, folded from source events the way the daemon folds its projected pages
 * (paseo 0.22.2 server/agent/timeline-projection), so a live chunk lands in
 * the row a later page returns for it, under the same anchor.
 */
export class TimelineRows {
  private rows: HeldRow[]
  private readonly calls = new Map<string, HeldRow>()
  private readonly stopped: Set<string>
  /** Calls the user refused. */
  readonly refused: Set<string>

  /** @param epoch Timeline the rows belong to.
   * @param entries Merged rows of the newest page.
   * @param endSeq Last source event the page covers.
   * @param runningTurn The turn whose text rows may still grow.
   * @param stopped Turns the user stopped.
   * @param refused Calls the user refused.
   */
  constructor(readonly epoch: string, entries: readonly TimelineEntry[], public endSeq: number, runningTurn?: string,
    stopped: readonly string[] = [], refused: readonly string[] = []) {
    this.stopped = new Set(stopped)
    this.refused = new Set(refused)
    this.rows = entries.map(({ seqStart, seqEnd, turnId, timestamp, item }) => {
      const recordedAt = Date.parse(timestamp)
      // The daemon keeps the time of the last event it merged into a row.
      const isMerged = seqEnd > seqStart
      const isSettled = item.type === 'tool_call' ? item.status !== 'running' : turnId === undefined || turnId !== runningTurn
      return {
        anchor: seqStart, seqEnd, turnId, item,
        startedAt: isMerged ? undefined : recordedAt,
        endedAt: isMerged && isSettled ? recordedAt : undefined,
      }
    })
    for (const row of this.rows) {
      if (row.item.type === 'tool_call') {
        this.calls.set(row.item.callId, row)
      }
    }
  }

  /** @returns Rows in display order. */
  held(): readonly HeldRow[] {
    return this.rows
  }

  /** @param turnId Turn that was stopped, or undefined when the daemon does not name it: then it is the newest one.
   * @returns The turn's end, when any of the turn is held.
   */
  stop(turnId: string | undefined): Row | undefined {
    const id = turnId ?? this.rows.at(-1)?.turnId
    if (id !== undefined) {
      this.stopped.add(id)
    }
    return this.stops().find(row => row.turn === id)
  }

  /** @param callId Call the user refused.
   * @returns Its row, when it is held.
   */
  refuse(callId: string): HeldRow | undefined {
    this.refused.add(callId)
    return this.calls.get(callId)
  }

  /** @returns The end of every stopped turn held, right after the turn's last row. */
  stops(): Row[] {
    return [...this.stopped].flatMap((turnId) => {
      const last = this.rows.findLast(row => row.turnId === turnId)
      return last ? [{
        id: brandString<ItemId>(`${this.epoch}:${turnId}:end`), turn: brandString<TurnId>(turnId), order: last.anchor + turnEndOffset,
        item: { kind: 'turn-end' as const, reason: 'cancelled' as const },
      }] : []
    })
  }

  /** @param seq The next source event.
   * @param item Its row.
   * @param turnId Its turn.
   * @param time When it was recorded.
   * @returns The row it changed or started.
   */
  fold(seq: number, item: Item, turnId: string | undefined, time: number): HeldRow {
    this.endSeq = seq
    const call = item.type === 'tool_call' ? this.calls.get(item.callId) : undefined
    if (item.type === 'tool_call' && call?.item.type === 'tool_call' && call.turnId === turnId) {
      call.item = mergeToolCall(call.item, item)
      call.seqEnd = Math.max(call.seqEnd, seq)
      if (item.status !== 'running') {
        call.endedAt = time
      }
      return call
    }
    const continued = this.continued(seq, item, turnId)
    if (continued && (continued.item.type === 'assistant_message' || continued.item.type === 'reasoning')
      && (item.type === 'assistant_message' || item.type === 'reasoning')) {
      continued.item = { ...continued.item, text: `${continued.item.text}${item.text}` }
      continued.seqEnd = Math.max(continued.seqEnd, seq)
      return continued
    }
    const row: HeldRow = { anchor: seq, seqEnd: seq, turnId, startedAt: time, endedAt: undefined, item }
    this.rows.push(row)
    if (item.type === 'tool_call') {
      this.calls.set(item.callId, row)
    }
    return row
  }

  /** @param retireFromSeq First anchor taken out.
   * @param seq The retirement's own event, which also ends the range.
   * @returns The rows taken out of the conversation.
   */
  retire(retireFromSeq: number, seq: number): HeldRow[] {
    this.endSeq = seq
    const isRetired = (row: HeldRow) => row.anchor >= retireFromSeq && row.anchor < seq
    const retired = this.rows.filter(isRetired)
    this.rows = this.rows.filter(row => !isRetired(row))
    for (const [callId, row] of this.calls) {
      if (isRetired(row)) {
        this.calls.delete(callId)
      }
    }
    return retired
  }

  /** A chunk continues the text row right before it. A reply chunk with a message id also continues the same reply
   * across notices and plugin rows that arrived in between, but never across a user message or a tool call. Either way
   * it must directly follow what the rows passed over cover.
   */
  private continued(seq: number, item: Item, turnId: string | undefined): HeldRow | undefined {
    const last = this.rows.at(-1)
    if (!last) {
      return undefined
    }
    const isAdjacent = last.seqEnd + 1 === seq
    const isReasoning = last.item.type === 'reasoning' && item.type === 'reasoning' && last.turnId === turnId
    if (isAdjacent && (isReasoning || continuesReply(last, item, turnId))) {
      return last
    }
    if (item.type !== 'assistant_message' || item.messageId === undefined) {
      return undefined
    }
    const index = this.rows.findLastIndex(row => row.item.type !== 'notification' && row.item.type !== 'plugin')
    const skipped = this.rows.slice(index + 1)
    const previous = this.rows[index]
    if (previous?.item.type !== 'assistant_message' || skipped.length === 0) {
      return undefined
    }
    const coveredThrough = Math.max(previous.seqEnd, ...skipped.map(row => row.seqEnd))
    const isSameReply = previous.item.messageId === item.messageId && continuesReply(previous, item, turnId)
    return isSameReply && coveredThrough + 1 === seq ? previous : undefined
  }
}

/** @param rows What the reader holds.
 * @param row One of its rows.
 * @returns The public row, or undefined when it is not shown.
 */
function publicRow({ epoch, refused }: TimelineRows, row: HeldRow): Row | undefined {
  const id = `${epoch}:${String(row.anchor)}`
  const item = conversationItem(row.item, id, refused)
  return item && {
    id: brandString<ItemId>(id), turn: brandString<TurnId>(row.turnId ?? id), order: row.anchor,
    ...(row.startedAt === undefined ? {} : { startedAt: row.startedAt }),
    ...(row.endedAt === undefined ? {} : { endedAt: row.endedAt }), item,
  }
}

/** @param rows Held rows.
 * @returns Those that are shown.
 */
function publicRows(rows: TimelineRows): Row[] {
  const shown = rows.held().map(row => publicRow(rows, row)).filter(row => row !== undefined)
  return [...shown, ...rows.stops()].sort((a, b) => a.order - b.order)
}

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

/** Live conversations of one agent. */
export class PaseoTimeline {
  /** @param runtime Shared private daemon.
   * @param instance Installation that owns the agents.
   * @param agent The agent served.
   * @param limits Window and backlog sizes.
   * @param refusals Where refused calls are remembered.
   */
  constructor(
    private readonly runtime: Runtime<Client>,
    private readonly instance: InstanceId,
    private readonly agent: PaseoAgent,
    private readonly limits: TimelineLimits,
    private readonly refusals: Refusals,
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
    const page = await this.read(native, signal, client => client.fetchAgentTimeline(native.id, {
      direction: 'before', cursor: { epoch, seq: anchor }, limit: this.limits.windowRows, wholeTurns: true,
    }))
    if (page.epoch !== epoch || page.staleCursor) {
      throw new ProviderFailure('stale', 'The conversation was replaced since the row was read')
    }
    const refused = this.refusals.of(native.id, page.agent)
    const rows = new TimelineRows(page.epoch, page.entries, anchor - 1, undefined, stoppedTurns(page.agent), refused)
    return { rows: publicRows(rows), hasEarlier: page.hasOlder }
  }

  /** @param native Read agent.
   * @param input Text to find, and where the search before stopped.
   * @param signal Caller cancellation.
   * @returns Messages of the whole history that contain it.
   */
  async search(native: NativeRef, input: SearchInput, signal: AbortSignal): Promise<SearchPage> {
    const { query, from } = input
    const page = await this.read(native, signal, client => client.searchAgentTimeline({
      agentId: native.id, query, ...(from === undefined ? {} : { cursor: from }),
    }))
    return {
      matches: page.locations.map(({ seq, role }) => ({ order: seq, role: role === 'user' ? 'user' : 'agent' })),
      ...(page.nextCursor === null ? {} : { next: page.nextCursor }),
    }
  }

  /** One read of the history. What it answers stays true whatever happens to the connection afterwards. */
  private async read<T>(native: NativeRef, signal: AbortSignal, call: (client: Client) => Promise<T>): Promise<T> {
    const foreign = foreignAgent(native, this.agent, this.instance)
    if (foreign) {
      throw foreign
    }
    return withLease(this.runtime, signal, async guard => (await guard.run(call)).take(), ({ outcome }) => valueOf(outcome))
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
    try {
      await observation.ready
      while (!ended()) {
        const { windowRows } = this.limits
        const page = (await guard.run(client => client.fetchAgentTimeline(agentId, { direction: 'tail', limit: windowRows, wholeTurns: true }))).take()
        if (!page.agent) {
          throw new ProviderFailure('not-found', 'The daemon has no such agent')
        }
        const { agent } = page
        const refused = this.refusals.of(agentId, agent)
        const endSeq = page.endCursor?.seq ?? -1
        const rows = new TimelineRows(page.epoch, page.entries, endSeq, agent.activeTurn?.turnId, stoppedTurns(agent), refused)
        const pending = new Map(page.agent.pendingPermissions.map(request => [request.id, request]))
        yield offerFrom<ConversationFrame>(guard, () => ({
          cursor: cursorOf(lease.generation, rows),
          kind: 'baseline',
          page: {
            state: { turn: activeTurn(agent) },
            rows: publicRows(rows),
            pending: [...pending.values()].map(request => pendingOf(this.agent, request)),
            hasEarlier: page.hasOlder,
          },
        }))
        yield* this.apply(changes, agentId, rows, pending, guard, scope)
      }
    } catch (error) {
      if (!scope.aborted) {
        throw error
      }
    } finally {
      stop()
      await observation.release()
    }
  }

  /** @yields Frames for each change, until the scope ends or the reader needs a fresh baseline. */
  private async *apply(
    changes: UpdateBuffer<Change>, agentId: string, rows: TimelineRows, pending: Map<string, PermissionRequest>,
    guard: Guard<Client>, scope: AbortSignal,
  ): AsyncGenerator<Offer<ConversationFrame>> {
    const cursor = () => cursorOf(guard.lease.generation, rows)
    const requests = (): ConversationFrame => ({ cursor: cursor(), kind: 'pending', requests: [...pending.values()].map(request => pendingOf(this.agent, request)) })
    for await (const change of changes.drain(scope)) {
      // A slow reader gets the current window instead of every change it missed.
      if (changes.size > this.limits.backlogLimit) {
        changes.clear()
        return
      }
      if (change.type === 'failed') {
        throw new ProviderFailure('offline', 'The timeline subscription failed', { cause: change.error })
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
        const row = publicRow(rows, rows.fold(seq, event.item, event.turnId, Date.parse(change.payload.timestamp)))
        if (row) {
          yield offerFrom<ConversationFrame>(guard, () => ({ cursor: cursor(), kind: 'upsert', row }))
        }
        continue
      }
      if (event.type === 'permission_requested') {
        pending.set(event.request.id, event.request)
        yield offerFrom(guard, requests)
        continue
      }
      const resolved = event.type === 'permission_resolved' ? pending.get(event.requestId) : undefined
      const callId = resolved && callOf(resolved)
      // The failed call came before this event. A refusal of the daemon's own, such as for a steered turn, is not the user's.
      if (callId !== undefined && this.refusals.of(agentId, null).includes(callId)) {
        const held = rows.refuse(callId)
        const row = held && publicRow(rows, held)
        if (row) {
          yield offerFrom<ConversationFrame>(guard, () => ({ cursor: cursor(), kind: 'upsert', row }))
        }
      }
      if (event.type === 'permission_resolved' && pending.delete(event.requestId)) {
        yield offerFrom(guard, requests)
        continue
      }
      if (event.type === 'turn_started' && event.turnId !== undefined) {
        const turn = { id: brandString<TurnId>(event.turnId), startedAt: Date.parse(change.payload.timestamp) }
        yield offerFrom<ConversationFrame>(guard, () => ({ cursor: cursor(), kind: 'state', state: { turn } }))
      }
      if (turnEnds.has(event.type)) {
        const stop = event.type === 'turn_canceled' ? rows.stop(event.turnId) : undefined
        if (stop) {
          yield offerFrom<ConversationFrame>(guard, () => ({ cursor: cursor(), kind: 'upsert', row: stop }))
        }
        // A turn that ended no longer waits for anything it asked.
        if (pending.size > 0) {
          pending.clear()
          yield offerFrom(guard, requests)
        }
        yield offerFrom<ConversationFrame>(guard, () => ({ cursor: cursor(), kind: 'state', state: { turn: null } }))
      }
    }
  }
}

/** @param generation Connection the reader follows.
 * @param rows What it holds.
 * @returns Its position, bound to the connection and timeline.
 */
function cursorOf(generation: number, rows: TimelineRows): Cursor {
  return brandString<Cursor>(`${String(generation)}:${rows.epoch}:${String(rows.endSeq)}`)
}
