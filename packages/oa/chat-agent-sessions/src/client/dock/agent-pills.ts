/** The pills of a conversation of the agent directory, from the state its agent reports. */
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { Goal, SessionState, Task } from '@openatelier/agent-contracts/public'
import { type PillFacts, type PillGoal, type PillTask, NO_FACTS } from './pills.ts'

/** What the user can do with a task. */
export interface TaskActions {
  readonly view: (session: SessionId, task: Pick<Task, 'id' | 'title' | 'startedAt'>) => Promise<void>
  readonly stop: (session: SessionId, id: Task['id']) => Promise<void>
  readonly putAway: (session: SessionId, ids: readonly Task['id'][]) => Promise<void>
}

/** Sends the agent a command as if the user had typed it. */
export type SayCommand = (session: SessionId, line: string) => Promise<void>

function pillTask(session: SessionId, task: Task, actions: TaskActions): PillTask {
  const { id, kind, title, detail, status, startedAt, endedAt } = task
  const can = (action: Task['actions'][number]): boolean => task.actions.includes(action)
  return {
    id, kind, title, detail, status, ...startedAt === undefined ? {} : { startedAt }, ...endedAt === undefined ? {} : { endedAt },
    ...can('follow-task') ? { view: () => actions.view(session, task) } : {},
    ...can('stop-task') ? { stop: () => actions.stop(session, id) } : {},
    ...can('archive-task') ? { putAway: () => actions.putAway(session, [id]) } : {},
  }
}

function pillGoal(
  session: SessionId, { command, text, phase, usedMs, since, canPause }: Goal, isRunning: boolean, say: SayCommand,
): PillGoal {
  const order = (word: string) => () => say(session, `/${command} ${word}`)
  return {
    text, phase, usedMs, draft: `/${command} ${text}`, clear: order('clear'),
    // An agent that can pause a goal takes its commands beside a turn. Any other may read one sent into a turn as plain words.
    isTurnInWay: isRunning && !canPause,
    ...since === undefined ? {} : { since },
    ...canPause ? { pause: order('pause'), resume: order('resume') } : {},
  }
}

/**
 * Read the pills of one conversation.
 * @param session - the conversation.
 * @param state - what its agent reports.
 * @param actions - what can be done with a task.
 * @param say - gives the agent a command.
 * @returns what the pills show.
 */
export function agentPills(session: SessionId, state: SessionState | undefined, actions: TaskActions, say: SayCommand): PillFacts {
  if (state === undefined) return NO_FACTS
  const { tasks = [], goal, turn = null } = state
  return {
    tasks: tasks.map(task => pillTask(session, task, actions)),
    goal: goal === undefined || goal === null ? undefined : pillGoal(session, goal, turn !== null, say),
  }
}
