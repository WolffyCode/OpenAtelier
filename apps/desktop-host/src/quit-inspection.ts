/** Quit-time inspection of CLI conversations and other interruptible work for the Electron shell. */

import type { Context } from '@deepseek-ai/cordis'
import { countRunningChats, inspectTasks } from '@openatelier/power'
import { runTaskCheck } from './update-tasks.ts'

const QUIT_CHECK_MS = 1_800

/** What quitting the Host now would affect. */
export interface DesktopQuitInspection {
  /** True unless both conversations and other registered work are known to be idle. */
  readonly activeTasks: boolean
  /** Whether the Host has armed local reminders. */
  readonly scheduledTasks: boolean
  /** Conversations whose agent works or waits for the user, for the tray menu; left out when they cannot be counted. */
  readonly runningChats?: number
}

/**
 * Register the quit inspector on the owning Host context.
 * @param ctx - Booted Desktop profile context; disposal makes the inspector reject and abandons running inspections.
 * @returns Registered work and the number of working conversations, if known.
 */
export function installDesktopQuitInspection(ctx: Context): () => Promise<DesktopQuitInspection> {
  const lifetime = new AbortController()
  ctx.effect(() => () => { lifetime.abort(new Error('desktop quit: Host is stopping')) })
  return async () => {
    try {
      return await runTaskCheck(lifetime.signal, QUIT_CHECK_MS, async (signal) => {
        const activity = await inspectTasks(ctx, signal)
        if (activity === 'unknown') return { activeTasks: true, scheduledTasks: false }
        const runningChats = await countRunningChats(ctx, signal)
        if (runningChats === undefined) return { activeTasks: true, scheduledTasks: false }
        return { activeTasks: activity === 'active' || runningChats > 0, runningChats, scheduledTasks: false }
      })
    } catch (error) {
      throw /* plain-error: The desktop shell only learns that the check failed. */ new Error(
        `desktop quit: ${String(error)}`, { cause: error },
      )
    }
  }
}
