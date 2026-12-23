/**
 * The goal of one Session for whoever draws it: the durable goal, its process-local activation and what can be done with
 * it. This package draws none of it.
 */

import type { RemoteResult } from '@deepseek-ai/dsh-api-remotes/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { GoalActivation, GoalId, GoalProjection } from '@deepseek-ai/dsh-goal/client'

/**
 * The one failure told without a wire call: the session projects no goal, so no CAS ref exists to address a mutation to.
 */
export interface GoalLocalFailure {
  readonly ok: false
  readonly error: { readonly code: 'no-current-goal'; readonly message: string }
}

/** Settled outcome of one goal mutation. The mutated goal arrives through the projection, so the success value stays unread. */
export type GoalActionResult = RemoteResult<unknown> | GoalLocalFailure

/** Process-local activation matched to one exact goal revision. */
export interface GoalActivationSnapshot {
  /** Exact current goal id, absent before create or after clear. */
  readonly id?: GoalId
  /** Exact current revision for the activation edge. */
  readonly revision?: number
  /** Process-local continuation state; absent while no matching edge is known. */
  readonly activation?: GoalActivation
}

/** One Session's goal. Every change is a compare-and-set on the goal projected when it is asked for. */
export interface GoalControls {
  /** The durable goal; undefined while it loads or the Session has no goals, null without one. */
  readonly goal: HostObservable<GoalProjection | null | undefined>
  /** Reads the Host only while something subscribes. */
  readonly activation: HostObservable<GoalActivationSnapshot>
  /** Pause an active goal. */
  readonly pause: () => Promise<GoalActionResult>
  /** Resume a paused, blocked or disarmed goal. */
  readonly resume: () => Promise<GoalActionResult>
  /** Clear the current goal (tombstone). */
  readonly clear: () => Promise<GoalActionResult>
}

/** The `uiGoal` service. */
export interface UiGoal {
  /**
   * The goal of one Session.
   * @param sessionId - a Session the Client holds.
   * @returns its goal and what can be done with it.
   * @throws when the Client does not hold the Session.
   */
  controlsOf(sessionId: SessionId): GoalControls
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** The goals of the Sessions, for an interface that draws them. */
    uiGoal: UiGoal
  }
}
