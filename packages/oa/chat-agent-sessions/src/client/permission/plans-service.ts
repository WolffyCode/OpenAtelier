/** Plans that wait for the user. */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { WindowParts } from '../window-parts.ts'

/** A plan an agent waits to have approved. */
export interface WaitingPlan {
  readonly title: string
  readonly markdown: string
}

/** This part of `ctx.agentSessions`. */
export interface PlansService {
  /**
   * The plans that wait for the user in open conversations, by the address their approval card opens them under. One that
   * was answered is not here any more, and neither is one of a conversation no tab shows.
   */
  readonly planReviews: HostObservable<ReadonlyMap<string, WaitingPlan>>
}

/**
 * Make this part of the service.
 * @param parts - what it is made from.
 * @returns the part.
 */
export function plansService(parts: WindowParts): PlansService {
  const { requests } = parts
  return { planReviews: requests.planReviews }
}
