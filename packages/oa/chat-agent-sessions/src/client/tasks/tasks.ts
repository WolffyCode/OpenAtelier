/** Subagents and background commands of the open conversations, and the conversation of a subagent the user looks at. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { Context } from '@deepseek-ai/cordis'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { SessionEntry, SessionRef, SessionState, Task, TaskId } from '@openatelier/agent-contracts/public'
import { explained, type Translate } from '../errors.ts'
import { storedMap, storeMap } from '../stored.ts'

/** Stands between a conversation's id and the task's in the id of a task's own conversation. */
const SEPARATOR = '/task/'
const STORAGE_KEY = 'oa.agent-tasks'

/** A subagent whose conversation was opened. */
export interface OpenedTask {
  readonly owner: SessionId
  readonly taskId: TaskId
  readonly title: string
  /** Since when it works, which the last rows of a long conversation do not tell. */
  readonly startedAt?: number | undefined
}

type Opened = ReadonlyMap<SessionId, OpenedTask>

/**
 * Tell a subagent's conversation from the others.
 * @param session - any conversation.
 * @returns whether it can be looked at only.
 */
export function isTaskSession(session: SessionId): boolean {
  return taskOfSession(session) !== undefined
}

/**
 * Tell whose subagent a conversation shows, by its id alone.
 * @param session - any conversation.
 * @returns the conversation it belongs to and the subagent, or undefined for one that is no subagent's.
 */
export function taskOfSession(session: SessionId): Pick<OpenedTask, 'owner' | 'taskId'> | undefined {
  const at = session.indexOf(SEPARATOR)
  if (at < 0) return undefined
  return { owner: brandString<SessionId>(session.slice(0, at)), taskId: brandString<TaskId>(session.slice(at + SEPARATOR.length)) }
}

/** What the user does with the tasks of a conversation. */
export class AgentTasks {
  /** Subagents looked at, by the id their conversation has in `ctx.sessions`. They outlive a reload, as the tabs on them do. */
  readonly opened = createSnapshotStore<Opened>(storedMap(STORAGE_KEY))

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
  open(owner: SessionId, { id: taskId, title, startedAt }: Pick<Task, 'id' | 'title' | 'startedAt'>): SessionId {
    const session = brandString<SessionId>(`${owner}${SEPARATOR}${taskId}`)
    this.keep(new Map(this.opened.getSnapshot()).set(session, { owner, taskId, title, startedAt }))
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
      const { undelivered: _undelivered, problem: _problem, lastPromptAt: _lastPromptAt, ...shared } = entry
      const listed = states.get(owner)?.tasks?.find(task => task.id === taskId)
      const isRunning = listed?.status === 'running' || (states.get(session)?.turn ?? null) !== null
      return [[session, {
        ...shared, title: listed?.title ?? title, updatedAt: listed?.endedAt ?? shared.updatedAt, unread: false, status: isRunning ? 'running' : 'idle', actions: ['follow'],
      }] as const]
    }))
  }

  /** Stop a subagent or a background command. */
  async stop(owner: SessionId, taskId: TaskId): Promise<void> {
    const result = await this.ctx.remote.oaConversation.stopTask(this.refOf(owner), taskId)
    if (!result.ok) throw explained(result.error, 'stop-task', this.translate)
  }

  /** Put finished subagents away, with their conversations. One that runs again by now stays as it is. */
  async putAway(owner: SessionId, taskIds: readonly TaskId[]): Promise<void> {
    const result = await this.ctx.remote.oaConversation.archiveTasks(this.refOf(owner), taskIds)
    if (!result.ok) throw explained(result.error, 'put-away', this.translate)
    const gone = new Set(taskIds.filter(id => !result.value.includes(id)))
    this.keep(new Map([...this.opened.getSnapshot()].filter(([, task]) => task.owner !== owner || !gone.has(task.taskId))))
  }

  private keep(opened: Opened): void {
    this.opened.set(opened)
    storeMap(STORAGE_KEY, opened)
  }
}
