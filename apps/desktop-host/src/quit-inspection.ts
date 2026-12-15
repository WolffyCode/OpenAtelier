/** Quit-time inspection of interruptible work and armed scheduled reminders for the Electron shell. */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-workspace'
import type {} from '@deepseek-ai/dsh-schedule'
import { inspectDesktopTasks } from './update-tasks.ts'

/** What quitting the Host now would affect. */
export interface DesktopQuitInspection {
  /**
   * Work the shared update-restart check also counts: running agents, queued messages, live jobs,
   * and registered interruptible work that is active or cannot confirm it is idle.
   */
  readonly activeTasks: boolean
  /** A loaded session holds a scheduled reminder whose timer is armed in this process. */
  readonly scheduledTasks: boolean
}

/**
 * Register the quit inspector on the owning Host context.
 * @param ctx - Booted Desktop profile context; disposal makes the inspector reject and abandons running inspections.
 * @returns Inspector reporting active tasks together with armed reminders of the loaded sessions
 *   (the `schedule` family of `workspace/session-activity`); reminders in sessions that were never
 *   loaded during this run cannot fire and are not counted.
 */
export function installDesktopQuitInspection(ctx: Context): () => Promise<DesktopQuitInspection> {
  let stopped = false
  const hostLifetime = new AbortController()
  ctx.effect(() => () => { stopped = true; hostLifetime.abort() })
  return async () => {
    if (stopped) throw new Error('desktop quit: Host is stopping')
    let activeTasks: boolean
    try {
      activeTasks = await inspectDesktopTasks(ctx, hostLifetime.signal)
    } catch (error) {
      throw new Error(`desktop quit: ${error instanceof Error ? error.message : String(error)}`, { cause: error })
    }
    let scheduledTasks = false
    for (const agent of ctx.agents.list()) {
      const activity = await ctx.waterfall('workspace/session-activity', { sessionId: agent.id }, () => Promise.resolve([]))
      if (activity.some(entry => entry.kind === 'schedule')) { scheduledTasks = true; break }
    }
    return { activeTasks, scheduledTasks }
  }
}
