/** Subagents and background commands of the open conversations, and the conversation of a subagent the user looks at. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { Context } from '@deepseek-ai/cordis'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { SessionEntry, SessionRef, SessionState, Task, TaskId } from '@openatelier/agent-contracts/public'
import { explained, type Translate } from '../errors.ts'

/** Stands between a conversation's id and the task's in the id of a task's own conversation. */
const SEPARATOR = '/task/'
const STORAGE_KEY = 'oa.agent-tasks'

/** A subagent whose conversation was opened. */
export interface OpenedTask {
  readonly owner: SessionId
  readonly taskId: TaskId
  readonly title: string
}

type Opened = ReadonlyMap<SessionId, OpenedTask>

/** Opened conversations outlive a reload, as the tabs on them do. */
function storedTasks(): Opened {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]')
    return new Map(Array.isArray(stored) ? stored as [SessionId, OpenedTask][] : [])
  } catch (error) {
    console.warn('[agent-sessions] opened subagents could not be read', error)
    return new Map()
  }
}

/**
 * Tell a subagent's conversation from the others.
 * @param session - any conversation.
 * @returns whether it can be looked at only.
 */
export function isTaskSession(session: SessionId): boolean {
  return session.includes(SEPARATOR)
}

/** What the user does with the tasks of a conversation. */
export class AgentTasks {
  /** Subagents looked at, by the id their conversation has in `ctx.sessions`. */
  readonly opened = createSnapshotStore<Opened>(storedTasks())
  /** Conversations whose list of tasks is unfolded. */
  readonly unfolded = createSnapshotStore<ReadonlySet<SessionId>>(new Set())

  /**
   * @param ctx - scope with the directory's Remote namespaces mounted.
   * @param refOf - a conversation's address in the directory.
   * @param translate - copy of this package.
   */
  constructor(
    private readonly ctx: Context, private readonly refOf: (session: SessionId) => SessionRef, private readonly translate: Translate,
  ) {}

  /**
   * Have a subagent's conversation listed, so it can be shown.
   * @param owner - the conversation it belongs to.
   * @param task - the subagent.
   * @returns the id of its conversation.
   */
  open(owner: SessionId, { id: taskId, title }: Pick<Task, 'id' | 'title'>): SessionId {
    const session = brandString<SessionId>(`${owner}${SEPARATOR}${taskId}`)
    this.keep(new Map(this.opened.getSnapshot()).set(session, { owner, taskId, title }))
    return session
  }

  /**
   * Describe the opened subagents as conversations of the directory.
   * @param owners - the directory's conversations.
   * @param states - what is known of the open ones.
   * @returns an entry for each whose own conversation is there.
   */
  entriesOf(
    owners: ReadonlyMap<SessionId, SessionEntry>, states: ReadonlyMap<SessionId, SessionState>,
  ): ReadonlyMap<SessionId, SessionEntry> {
    return new Map([...this.opened.getSnapshot()].flatMap(([session, { owner, taskId, title }]) => {
      const entry = owners.get(owner)
      if (entry === undefined) return []
      const { undelivered: _undelivered, problem: _problem, ...shared } = entry
      const listed = states.get(owner)?.tasks?.find(task => task.id === taskId)
      const isRunning = listed?.status === 'running' || (states.get(session)?.turn ?? null) !== null
      return [[session, {
        ...shared, title: listed?.title ?? title, unread: false, status: isRunning ? 'running' : 'idle', actions: ['follow'],
      }] as const]
    }))
  }

  /** Stop a subagent or a background command. */
  async stop(owner: SessionId, taskId: TaskId): Promise<void> {
    const result = await this.ctx.remote.oaConversation.stopTask(this.refOf(owner), taskId)
    if (!result.ok) throw explained(result.error, this.translate)
  }

  /** Put a finished subagent away, with its conversation. */
  async putAway(owner: SessionId, taskId: TaskId): Promise<void> {
    const result = await this.ctx.remote.oaConversation.archiveTask(this.refOf(owner), taskId)
    if (!result.ok) throw explained(result.error, this.translate)
    this.keep(new Map([...this.opened.getSnapshot()].filter(([, task]) => task.owner !== owner || task.taskId !== taskId)))
  }

  /** Unfold or fold the list of a conversation's tasks. */
  fold(session: SessionId, isUnfolded: boolean): void {
    const next = new Set(this.unfolded.getSnapshot())
    if (isUnfolded) next.add(session)
    else next.delete(session)
    this.unfolded.set(next)
  }

  private keep(opened: Opened): void {
    this.opened.set(opened)
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...opened]))
  }
}
