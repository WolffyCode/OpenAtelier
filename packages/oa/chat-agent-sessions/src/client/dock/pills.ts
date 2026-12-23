/** What the pills above the composer show, the same for a conversation of any agent. */

/** What says why a task ended before it was done though nobody stopped it, by its status. */
export const CUT_SHORT = { 'output-limit': 'task.outputLimit', 'blocked': 'task.blocked' } as const

/** A subagent or a background command. */
export interface PillTask {
  readonly id: string
  readonly kind: 'subagent' | 'command'
  readonly title: string
  /** The kind of subagent, its model, strength and use, or the command itself; empty where nothing more is known. */
  readonly detail: string
  readonly status: 'running' | 'completed' | 'failed' | 'stopped' | keyof typeof CUT_SHORT
  readonly startedAt?: number
  readonly endedAt?: number
  /** The end of what it wrote, where that can be read while it is looked at. */
  readonly watchOutput?: () => () => void
  readonly output?: string
  /** Open its conversation beside this one. */
  readonly view?: () => Promise<void>
  readonly stop?: () => Promise<void>
  /** Take it off the list once it has ended. */
  readonly putAway?: () => Promise<void>
}

/** How a goal stands: `resting` is one that goes on once the user says so, as after the conversation was opened anew. */
export type GoalPhase = 'active' | 'resting' | 'paused' | 'blocked'

/** What the agent keeps working towards. */
export interface PillGoal {
  readonly text: string
  readonly phase: GoalPhase
  /** Time spent on it before `since`. */
  readonly usedMs?: number
  /** Since when it is worked on without a break, absent while it is not. */
  readonly since?: number
  /** What keeps it from going on. */
  readonly reason?: string
  /** What the composer is given so the user can change the goal. */
  readonly draft: string
  readonly pause?: () => Promise<void>
  readonly resume?: () => Promise<void>
  readonly clear: () => Promise<void>
  /** Its agent takes a command only between turns, and one runs. */
  readonly isTurnInWay?: boolean
}

/** Everything but the to-do list, which every conversation has as a projection. */
export interface PillFacts {
  readonly tasks: readonly PillTask[]
  readonly goal: PillGoal | undefined
}

/** A pill, by what it opens. */
export type PillKey = 'goal' | 'agents' | 'scripts' | 'todos'

/** What a conversation without any of it has. */
export const NO_FACTS: PillFacts = { tasks: [], goal: undefined }

/**
 * Time a goal has been worked on.
 * @param goal - the goal.
 * @param now - the time now.
 * @returns milliseconds, or undefined when its agent does not tell.
 */
export function goalTime({ usedMs, since }: PillGoal, now: number): number | undefined {
  if (usedMs === undefined && since === undefined) return undefined
  return (usedMs ?? 0) + (since === undefined ? 0 : Math.max(0, now - since))
}
