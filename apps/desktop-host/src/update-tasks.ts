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

// Leave time for IPC before the shell's two and ten second control deadlines.
const UPDATE_CHECK_MS = 9_000

/**
 * Bound one control request, including admitted writes or reminder listeners
 * that do not themselves take a signal.
 * @param lifetime - Host or lock lifetime.
 * @param budgetMs - Host portion of the shell request deadline.
 * @param check - work owned by this request.
 * @returns the result before disposal, supersession or timeout.
 */
export async function runTaskCheck<T>(lifetime: AbortSignal, budgetMs: number, check: (signal: AbortSignal) => Promise<T>): Promise<T> {
  lifetime.throwIfAborted()
  const deadline = new AbortController()
  const signal = AbortSignal.any([lifetime, deadline.signal])
  const timer = setTimeout(() => { deadline.abort(/* plain-error: The desktop shell only learns that the check failed. */ new Error(
    'task inspection timed out',
  )) }, budgetMs)
  const aborted = Promise.withResolvers<never>()
  const cancel = (): void => { aborted.reject(signal.reason) }
  signal.addEventListener('abort', cancel, { once: true })
  try {
    const result = await Promise.race([check(signal), aborted.promise])
    signal.throwIfAborted()
    return result
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', cancel)
  }
}

/**
 * Read one roster for activity and reminders. Keep registered activity
 * separate because an update may only override ordinary agent and job work.
 * @param ctx - booted Desktop profile.
 * @param signal - current control request.
 * @returns roster, native busy state and merged registered activity.
 */
export async function inspectDesktopTasks(ctx: Context, signal: AbortSignal) {
  const agents = ctx.get('agents')
  const jobs = ctx.get('jobs')
  const workspaces = ctx.get('workspaceRegistry')
  if (agents === undefined || jobs === undefined || workspaces === undefined) {
    throw /* plain-error: The desktop shell only learns that the check failed. */ new Error('task services are unavailable')
  }
  const roster = agents.list()
  const busy = hasDesktopActiveTasks(roster, jobs)
  const activity = await workspaces.activities.inspect(signal)
  return { roster, busy, activity }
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
  let lock: AbortController | undefined
  // Unlock aborts the lock before thawing. Once its last release is
  // confirmed by the owner, the abandoned lock no longer gates requests.
  const locked = (): boolean => lock !== undefined
    && (!lock.signal.aborted || ctx.get('workspaceRegistry')?.activities.recovering !== false)
  const hostLifetime = new AbortController()
  ctx.effect(() => () => { hostLifetime.abort(new Error('desktop update: Host is stopping')) })
  const pendingRequests = new Set<Promise<void>>()
  ctx.on('connection/request', async (_request, response, next) => {
    if (locked()) {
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
    hostLifetime.signal.throwIfAborted()
    const activities = ctx.get('workspaceRegistry')?.activities
    if (action === 'unlock') {
      lock?.abort(new Error('desktop update: admission lock was superseded'))
      activities?.thaw()
      lock = undefined
      return hasDesktopActiveTasks(ctx.agents.list(), ctx.jobs)
    }
    if (action === 'inspect') {
      return runTaskCheck(hostLifetime.signal, UPDATE_CHECK_MS, async (signal) => {
        const { busy, activity } = await inspectDesktopTasks(ctx, signal)
        return busy || activity !== 'idle'
      })
    }
    if (!activities) throw new Error('desktop update: task services are unavailable')
    if (locked()) throw /* plain-error: The desktop shell only learns that the check failed. */ new Error(
      'desktop update: admission already locked',
    )
    lock = new AbortController()
    const lifetime = AbortSignal.any([hostLifetime.signal, lock.signal])
    const version = activities.version
    const busy = await runTaskCheck(lifetime, UPDATE_CHECK_MS, async (signal) => {
      await Promise.all(pendingRequests)
      signal.throwIfAborted()
      await activities.freeze(signal)
      signal.throwIfAborted()
      const snapshot = await inspectDesktopTasks(ctx, signal)
      if (snapshot.activity !== 'idle') throw /* plain-error: The desktop shell only learns that the check failed. */ new Error(
        `desktop update: registered work is ${snapshot.activity}`,
      )
      return snapshot.busy
    })
    lifetime.throwIfAborted()
    if (version !== activities.version || activities !== ctx.get('workspaceRegistry')?.activities) {
      throw /* plain-error: The desktop shell only learns that the check failed. */ new Error(
        'desktop update: activity registrations changed',
      )
    }
    return busy
  }
  return {
    request,
    get locked() { return locked() },
  }
}
