/** What the pills above the composer show, the same for a conversation of any agent. */
import type { WorkspaceFile } from '@openatelier/agent-contracts/public'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/** What says how a task ended before it was done, by its status. One that failed says so in its own way. */
export const CUT_SHORT = { 'stopped': 'task.stopped', 'output-limit': 'task.outputLimit', 'blocked': 'task.blocked' } as const

/** How a task ended before it was done. */
export type CutShort = keyof typeof CUT_SHORT

/** A subagent or a background command. */
export interface PillTask {
  readonly id: string
  /** What the model calls a subagent of DSH's, unique in its conversation: the result of the call that started it tells no id. */
  readonly name?: string
  readonly kind: 'subagent' | 'command'
  /** The conversation of a subagent that has one of its own, which may run on another CLI. */
  readonly session?: SessionId
  readonly detach?: () => Promise<void>
  readonly title: string
  /** The kind of subagent, its model, strength and use, or the command itself; empty where nothing more is known. */
  readonly detail: string
  readonly status: 'running' | 'completed' | 'failed' | CutShort
  readonly startedAt?: number
  readonly endedAt?: number
  /** The end of what it wrote, where that can be read while it is looked at. */
  readonly watchOutput?: () => () => void
  readonly output?: string
  /** Open its conversation beside this one. */
  readonly view?: () => Promise<void>
  /** A failed stop stays visible after the command leaves the live list. */
  readonly stopFailure?: string
  readonly dismissFailure?: () => void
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

/** A subagent that was not put away with the others. */
export interface NotPutAway { readonly title: string; readonly reason: string }

/** Everything but the to-do list, which every conversation has as a projection. */
export interface PillFacts {
  readonly workspace?: {
    readonly additions: number
    readonly deletions: number
    readonly files: (signal: AbortSignal) => Promise<readonly WorkspaceFile[]>
  }
  readonly tasks: readonly PillTask[]
  /** Takes every subagent off the list that has ended by the time it is asked, and tells which ones it could not. */
  readonly putAwayEnded?: () => Promise<readonly NotPutAway[]>
  readonly goal: PillGoal | undefined
}

/** A pill, by what it opens. */
export type PillKey = 'workspace' | 'goal' | 'agents' | 'scripts' | 'todos'

/**
 * Tell whether a task ended before it was done.
 * @param status - how it stands.
 * @returns whether something cut it short.
 */
export function isCutShort(status: PillTask['status']): status is CutShort {
  return status in CUT_SHORT
}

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
