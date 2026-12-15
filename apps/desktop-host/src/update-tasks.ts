/** Desktop installation admission, task inspection, and interruptible-work shutdown for the shared Web Host. */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-jobs'
import type {} from '@deepseek-ai/dsh-client-connection'
import type { ShutdownReason, StopResult } from '@deepseek-ai/dsh-workspace'

/**
 * Whether stopping the Host now would interrupt work: a generating or tool-running
 * agent (including subagents and turns waiting for approval), queued inbox
 * messages, or a running or stopping background job.
 * @param liveAgents - Current agent roster.
 * @param jobs - Job registry queried for the global roster and each agent's own jobs.
 * @returns true when any of those conditions holds.
 */
export function hasDesktopActiveTasks(liveAgents: ReturnType<Context['agents']['list']>, jobs: Context['jobs']): boolean {
  return liveAgents.some(agent => agent.status === 'running'
    || agent.inbox.nextTurn.length > 0 || agent.inbox.nextStep.length > 0)
    || [undefined, ...liveAgents].some(agent => jobs.list(agent?.id)
      .some(job => job.status === 'running' || job.status === 'stopping'))
}

/**
 * Whether stopping the Host now would interrupt Session work or registered
 * interruptible work. A source that is active or cannot confirm idleness counts.
 * @param ctx - Booted Desktop profile context.
 * @param signal - abandons the interruptible-work inspection; unanswered sources count as active.
 * @returns true when {@link hasDesktopActiveTasks} holds or the workspace activity registry is not idle.
 * @throws Error when the task services or the workspace registry are unavailable.
 */
export async function inspectDesktopTasks(ctx: Context, signal: AbortSignal): Promise<boolean> {
  const agents = ctx.get('agents')
  const jobs = ctx.get('jobs')
  const workspaces = ctx.get('workspaceRegistry')
  if (agents === undefined || jobs === undefined || workspaces === undefined) throw new Error('task services are unavailable')
  if (hasDesktopActiveTasks(agents.list(), jobs)) return true
  return await workspaces.activities.inspect(signal) !== 'idle'
}

/**
 * Stop registered interruptible work before the Host profile shuts down.
 * @param ctx - Booted Desktop profile context.
 * @param reason - why the Host stops.
 * @param deadlineMs - absolute `performance.now()` value shared by every source.
 * @returns the registry's stop result; `stopped` when the workspace registry is absent, since then no source could register.
 */
export async function stopDesktopInterruptibleWork(ctx: Context, reason: ShutdownReason, deadlineMs: number): Promise<StopResult> {
  const workspaces = ctx.get('workspaceRegistry')
  if (workspaces === undefined) return { kind: 'stopped' }
  return await workspaces.activities.stop(reason, deadlineMs, new AbortController().signal)
}

/**
 * Whether the Host acknowledges a shutdown to the shell. Without the
 * acknowledgement the shell refuses an update install (`apps/desktop/src/host-process.ts`
 * `stop(requireGraceful)`), so an update whose interruptible work is still pending
 * withholds it; a quit or disposal acknowledges and leaves the pending work for the next launch to reclaim.
 * @param reason - why the Host stopped.
 * @param interruptible - result of {@link stopDesktopInterruptibleWork}.
 * @returns true when the shell may treat the shutdown as complete.
 */
export function acknowledgesShutdown(reason: ShutdownReason, interruptible: StopResult): boolean {
  return reason !== 'update' || interruptible.kind === 'stopped'
}

/** Update admission on one Host: answers the shell's `update-tasks` requests. */
export interface DesktopUpdateTaskControl {
  /**
   * Run one shell action. `lock` refuses new API requests, drains admitted
   * ones, freezes interruptible work, and rechecks; `unlock` reverses it.
   * @param action - the shell's update-tasks action.
   * @returns whether stopping now would interrupt work.
   */
  request(action: 'inspect' | 'lock' | 'unlock'): Promise<boolean>
  /** Whether the update lock is held; a shutdown requested under the lock is an update. */
  readonly locked: boolean
}

/**
 * Register update admission on the owning Host context.
 * @param ctx - Booted Desktop profile context; disposal removes the request listener and abandons inspections.
 * @returns Task control whose lock refuses new API requests, drains admitted requests, freezes interruptible work, and rechecks work.
 */
export function installDesktopUpdateTaskControl(ctx: Context): DesktopUpdateTaskControl {
  let locked = false
  let lockGeneration = 0
  let stopped = false
  const hostLifetime = new AbortController()
  ctx.effect(() => () => { stopped = true; hostLifetime.abort() })
  const pendingRequests = new Set<Promise<void>>()
  ctx.on('connection/request', async (_request, response, next) => {
    if (locked) {
      response.writeHead(503)
      response.end()
      return
    }
    const finished = Promise.withResolvers<void>()
    pendingRequests.add(finished.promise)
    try { await next() }
    finally { pendingRequests.delete(finished.promise); finished.resolve() }
  })
  const request = async (action: 'inspect' | 'lock' | 'unlock'): Promise<boolean> => {
    if (stopped) throw new Error('desktop update: Host is stopping')
    if (action === 'unlock') {
      locked = false
      lockGeneration++
      ctx.get('workspaceRegistry')?.activities.thaw()
    }
    if (action === 'lock') {
      locked = true
      const generation = ++lockGeneration
      // Read requests are not tasks; admitted writes must finish before the final work check.
      await Promise.all(pendingRequests)
      if (stopped) throw new Error('desktop update: Host is stopping')
      if (generation !== lockGeneration) throw new Error('desktop update: admission lock was superseded')
      // A source that cannot freeze rejects the lock; the shell's unlock then thaws every source.
      await ctx.get('workspaceRegistry')?.activities.freeze(hostLifetime.signal)
    }
    try {
      return await inspectDesktopTasks(ctx, hostLifetime.signal)
    } catch (error) {
      throw new Error(`desktop update: ${error instanceof Error ? error.message : String(error)}`, { cause: error })
    }
  }
  return {
    request,
    get locked() { return locked },
  }
}
