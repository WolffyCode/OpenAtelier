/** The directory's Sessions as catalog rows, and putting them away. */
import type { Context } from '@deepseek-ai/cordis'
import type { SessionRequestId, SessionSummary } from '@deepseek-ai/dsh-api-session-controller/types'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { TodoItem } from '@deepseek-ai/dsh-tool-todo/client'
import type {
  AgentInputs, Capability, HostId, MessageId, QueuedMessage, Row, SessionEntry, SessionRef, Task,
} from '@openatelier/agent-contracts/public'
import { toDshSessionId, toOaSessionId } from '@openatelier/chat-content-embedded/session-ids'
import { explained, type Doing, type Translate } from '../errors.ts'
import type { AgentChoice } from '../service.ts'
import type { AgentTasks } from '../tasks/tasks.ts'
import type { AgentDeliveries } from './deliveries.ts'
import { imageLimitsOf } from './images.ts'
import type { PlannedMoves } from './moves.ts'
import type { SeatNames } from './names.ts'
import { inboxOf } from './queue.ts'
import type { AgentReading } from './reading.ts'
import type { AgentStates } from './states.ts'

/**
 * The DSH endpoints an agent's Session answers here, by the action it has to report for each. Any other one is refused.
 * Nothing is uploaded for it, but the composer takes images and files only where uploads are allowed.
 */
const ENDPOINTS: Partial<Record<Capability, readonly string[]>> = {
  send: ['session/prompt', 'fileUploads/upload'], cancel: ['session/cancel'], rename: ['session/rename'],
  archive: ['workspace/archiveSession'],
}

/** What counts as running, a turn that waits for the user included. */
export const BUSY: ReadonlySet<SessionEntry['status']> = new Set(['running', 'needs-input'])

/** A catalog row and what it was made from. */
interface ToldRow {
  readonly entry: SessionEntry
  readonly queue: readonly QueuedMessage[] | undefined
  readonly todos: readonly TodoItem[] | undefined
  readonly inputs: AgentInputs | undefined
  readonly row: SessionSummary
}

/** What the rows are made from. */
interface ListParts {
  /** Scope with the directory's Remote namespaces mounted. */
  readonly ctx: Context
  /** Host the directory belongs to. */
  readonly hostId: HostId
  readonly translate: Translate
  readonly refOf: (session: SessionId) => SessionRef
  readonly names: SeatNames
  readonly deliveries: AgentDeliveries
  readonly states: AgentStates
  readonly moves: PlannedMoves
  readonly reading: AgentReading
  readonly tasks: AgentTasks
  /** The request a message was sent with from here. */
  readonly requestOf: (message: MessageId) => SessionRequestId | undefined
}

/** Lists the Sessions, and keeps the rows the same objects while nothing in them changes. */
export class SessionList {
  readonly rows = createSnapshotStore<readonly SessionSummary[]>([])
  /** The directory's own description of each Session. */
  readonly entries = createSnapshotStore<ReadonlyMap<SessionId, SessionEntry>>(new Map())
  /** What each Session answers, as DSH's access checks ask it; its interface leaves out the controls of the rest. */
  readonly grants = createSnapshotStore<ReadonlyMap<SessionId, ReadonlySet<string>>>(new Map())

  /** Sessions made here that the index has not listed yet. */
  private readonly adopted = new Map<SessionId, SessionEntry>()

  private readonly plans = new Map<SessionId, readonly TodoItem[]>()
  private readonly told = new Map<SessionId, ToldRow>()
  private mark = Date.now()

  /** @param parts - what the rows are made from. */
  constructor(private readonly parts: ListParts) {}

  /**
   * Take in the directory's Sessions as they stand now.
   * @param listed - every Session of the index that DSH does not open itself.
   */
  update(listed: readonly SessionEntry[]): void {
    const entries = new Map(listed.map(entry => [toDshSessionId(entry.ref.id), entry]))
    for (const [id, entry] of this.adopted) {
      if (entries.has(id)) this.adopted.delete(id)
      else entries.set(id, entry)
    }
    this.listed = entries
    this.publish()
    for (const [id, { undelivered }] of entries) this.parts.deliveries.listedAs(id, undelivered)
  }

  /**
   * List a Session just made, so it can be opened before the index tells of it.
   * @param ref - the Session.
   * @param choice - what it was made with.
   * @param cwd - its directory.
   * @returns its id in `ctx.sessions`.
   */
  adopt(ref: SessionRef, choice: AgentChoice & Pick<SessionEntry, 'origin'>, cwd: string): SessionId {
    const id = toDshSessionId(ref.id)
    if (this.listed.has(id)) return id
    const now = Date.now()
    const entry: SessionEntry = {
      ...choice, ref, cwd, title: '', updatedAt: now, lastPromptAt: now, archived: false, unread: false, reachable: true, status: 'idle',
      recovery: 'ready', actions: ['follow', 'send'],
    }
    this.adopted.set(id, entry)
    this.listed = new Map(this.listed).set(id, entry)
    this.publish()
    return id
  }

  /**
   * List a subagent's conversation so it can be shown.
   * @param owner - the conversation it belongs to.
   * @param task - the subagent.
   * @returns its id in `ctx.sessions`.
   */
  openTask(owner: SessionId, task: Pick<Task, 'id' | 'title' | 'startedAt'>): SessionId {
    const id = this.parts.tasks.open(owner, task)
    this.publish()
    return id
  }

  /** The directory's Sessions as last told, without the subagents looked at. */
  listed: ReadonlyMap<SessionId, SessionEntry> = new Map()

  /** Tell the rows anew. */
  publish(): void {
    const entries = new Map([...this.listed, ...this.parts.tasks.entriesOf(this.listed, this.parts.states.current.getSnapshot())])
    this.entries.set(entries)
    this.parts.reading.update(this.listed)
    this.grants.set(new Map([...entries].map(([id, { actions }]) =>
      [id, new Set(actions.flatMap(action => ENDPOINTS[action] ?? []))])))
    this.rows.set([...entries].map(([id, entry]) => this.rowOf(id, entry)))
    this.parts.moves.refresh()
  }

  /** The Session's row, the same object until something in it changed. */
  private rowOf(sessionId: SessionId, entry: SessionEntry): SessionSummary {
    const todos = this.plans.get(sessionId)
    const { queue } = this.parts.states.current.getSnapshot().get(sessionId) ?? {}
    const known = this.told.get(sessionId)
    const inputs = this.parts.names.inputsOf(entry.agentId)
    if (known?.entry === entry && known.todos === todos && known.queue === queue && known.inputs === inputs) return known.row
    // The composer checks images against these while they are added.
    const imageLimits = inputs === undefined ? undefined : imageLimitsOf(inputs)
    const owner = entry.parent ? toDshSessionId(entry.parent.id) : this.parts.tasks.opened.getSnapshot().get(sessionId)?.owner
    const row: SessionSummary = {
      ...owner === undefined ? {} : { origin: 'subagent', parentSessionId: owner },
      sessionId, agentAvailable: entry.reachable, updatedAt: entry.updatedAt, running: BUSY.has(entry.status), blank: false, cwd: entry.cwd,
      projections: {
        kind: 'sequenced', asOfSeq: this.nextMark(),
        values: {
          ...entry.title === '' ? {} : { title: entry.title },
          sessionListMetadata: { blank: false, lastPromptAt: entry.lastPromptAt ?? null }, ...todos === undefined ? {} : { todos },
          ...imageLimits === undefined ? {} : { imageLimits },
          ...queue === undefined ? {} : { inbox: inboxOf(queue, message => this.parts.requestOf(message)) },
        },
      },
    }
    this.told.set(sessionId, { entry, todos, queue, inputs, row })
    return row
  }

  /** Projection values are ordered by a mark that only grows, across a reload of the window too. */
  nextMark(): number {
    this.mark += 1
    return this.mark
  }

  /** The agent's to-do list is the last one any row carries. */
  takePlan(sessionId: SessionId, rows: readonly Row[]): void {
    const plan = rows.findLast(row => row.item.kind === 'update' && row.item.update.sessionUpdate === 'plan')
    if (plan?.item.kind !== 'update' || plan.item.update.sessionUpdate !== 'plan') return
    this.plans.set(sessionId, plan.item.update.entries.map(({ content, status }) => ({ content, status })))
    this.publish()
  }

  /** Whether a conversation is one of the directory. */
  owns(sessionId: SessionId): boolean {
    return this.entries.getSnapshot().has(sessionId)
  }

  /** Release a linked Session in place. Its index update supplies the new tree. */
  async detach(sessionId: SessionId): Promise<void> {
    const result = await this.parts.ctx.remote.oaSessionIndex.detach(this.parts.refOf(sessionId))
    if (!result.ok) throw explained(result.error, 'detach', this.parts.translate)
  }

  readonly archive = {
    isRunning: (sessionId: SessionId): boolean => {
      const status = this.entries.getSnapshot().get(sessionId)?.status
      return status === 'running' || status === 'needs-input'
    },
    setArchived: (sessionId: SessionId, archived: boolean): Promise<void> => this.setArchived(sessionId, archived),
  }

  /** Tells whether the user has a conversation open, while the interface says. */
  isOpen: ((sessionId: SessionId) => boolean) | undefined

  /** The nearest conversations under one that are open, none of which is under another of them. */
  private openUnder(sessionId: SessionId): SessionId[] {
    const parent = toOaSessionId(sessionId)
    const children = [...this.entries.getSnapshot()].filter(([, entry]) => entry.parent?.id === parent && !entry.archived)
    return children.flatMap(([child]) => this.isOpen?.(child) === true ? [child] : this.openUnder(child))
  }

  /** Put a Session away or bring it back; the index tells when it happened. A subagent is never put away for its owner. */
  async setArchived(sessionId: SessionId, archived: boolean, doing: Doing = archived ? 'archive' : 'restore'): Promise<void> {
    const { oaSessionIndex } = this.parts.ctx.remote
    // The daemon would put them away too: it knows nothing of what is open here.
    for (const open of archived ? this.openUnder(sessionId) : []) await this.detach(open)
    const ref: SessionRef = { hostId: this.parts.hostId, id: toOaSessionId(sessionId) }
    const result = await (archived ? oaSessionIndex.archive(ref) : oaSessionIndex.unarchive(ref))
    if (!result.ok) throw explained(result.error, doing, this.parts.translate)
  }
}
