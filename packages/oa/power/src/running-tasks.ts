/** Whether work runs on this Host, for whoever is about to stop it or lets its computer sleep. */
import type { Context } from '@deepseek-ai/cordis'
import type { Activity } from '@deepseek-ai/dsh-workspace'
import type {} from '@openatelier/paseo-runtime'

/**
 * The private runtime registers its CLI conversations with the workspace alongside other interruptible work.
 * An empty registry during startup or disposal cannot confirm that the conversations are idle.
 * @param ctx - booted Host profile.
 * @param signal - deadline for all registered sources.
 * @returns the combined activity, including unknown when a source cannot answer.
 */
export async function inspectTasks(ctx: Context, signal: AbortSignal): Promise<Activity> {
  const workspaces = ctx.get('workspaceRegistry')
  if (!workspaces) {
    throw /* plain-error: Callers only learn that the check failed. */ new Error('task services are unavailable')
  }
  if (!ctx.get('oaPaseoRuntime')) return 'unknown'
  return workspaces.activities.inspect(signal)
}

/**
 * Count the conversations whose agent works or waits for the user, subagents aside. Nothing is started to find out.
 * @param ctx - booted Host profile.
 * @param signal - the caller's patience.
 * @returns their number, or undefined without a runtime; rejects if the daemon does not answer.
 */
export async function countRunningChats(ctx: Context, signal: AbortSignal): Promise<number | undefined> {
  return ctx.get('oaPaseoRuntime')?.countWorking(signal)
}
