/** Quit-time inspection of interruptible work and armed scheduled reminders for the Electron shell. */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-workspace'
import type {} from '@deepseek-ai/dsh-schedule'
import { countRunningChats, inspectTasks } from '@openatelier/power'
import { runTaskCheck } from './update-tasks.ts'

const QUIT_CHECK_MS = 1_800

/** What quitting the Host now would affect. */
export interface DesktopQuitInspection {
  /**
   * Work the shared update-restart check also counts: running agents, queued messages, live jobs,
   * and registered interruptible work that is active or cannot confirm it is idle.
   */
  readonly activeTasks: boolean
  /** A loaded session holds a scheduled reminder whose timer is armed in this process. */
  readonly scheduledTasks: boolean
  /** Conversations whose agent works or waits for the user, for the tray menu; left out when they cannot be counted. */
  readonly runningChats?: number
}

/**
 * Register the quit inspector on the owning Host context.
 * @param ctx - Booted Desktop profile context; disposal makes the inspector reject and abandons running inspections.
 * @returns Inspector reporting active tasks together with armed reminders of the loaded sessions
 *   (the `schedule` family of `workspace/session-activity`); reminders in sessions that were never
 *   loaded during this run cannot fire and are not counted.
 */
export function installDesktopQuitInspection(ctx: Context): () => Promise<DesktopQuitInspection> {
  const lifetime = new AbortController()
  ctx.effect(() => () => { lifetime.abort(new Error('desktop quit: Host is stopping')) })
  return async () => {
    try {
      return await runTaskCheck(lifetime.signal, QUIT_CHECK_MS, async (signal) => {
        const { roster, busy, activity } = await inspectTasks(ctx, signal)
        const runningChats = await countRunningChats(ctx, signal).catch((_uncounted: unknown) => undefined)
        const found = { activeTasks: busy || activity !== 'idle', ...runningChats === undefined ? {} : { runningChats } }
        for (const agent of roster) {
          signal.throwIfAborted()
          const reminders = await ctx.waterfall('workspace/session-activity', { sessionId: agent.id }, () => Promise.resolve([]))
          if (reminders.some(entry => entry.kind === 'schedule')) return { ...found, scheduledTasks: true }
        }
        return { ...found, scheduledTasks: false }
      })
    } catch (error) {
      throw /* plain-error: The desktop shell only learns that the check failed. */ new Error(
        `desktop quit: ${String(error)}`, { cause: error },
      )
    }
  }
}
