/** Whether work runs on this Host, for whoever is about to stop it or lets its computer sleep. */
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { Activity } from '@deepseek-ai/dsh-workspace'
import type {} from '@deepseek-ai/dsh-jobs'
import type {} from '@openatelier/paseo-runtime'

/** What runs on the Host at one moment. */
export interface RunningTasks {
  /** The live DeepSeek agents, running or not. */
  readonly roster: readonly Agent[]
  /** Whether an agent, a queued message or a background job works. */
  readonly busy: boolean
  /** Work of everybody else: `active` when any of it runs, `unknown` when somebody could not tell. */
  readonly activity: Activity
}

/**
 * Whether stopping the Host now would interrupt an agent or a job: a generating or tool-running agent (including
 * subagents and turns waiting for approval), queued inbox messages, or a running or stopping background job.
 * @param liveAgents - Current agent roster.
 * @param jobs - Job registry queried for the global roster and each agent's own jobs.
 * @returns true when any of those conditions holds.
 */
export function hasActiveTasks(liveAgents: readonly Agent[], jobs: Context['jobs']): boolean {
  const isAgentBusy = (agent: Agent): boolean => agent.status === 'running'
    || agent.inbox.nextTurn.length > 0 || agent.inbox.nextStep.length > 0
  const hasLiveJob = (agent: Agent | undefined): boolean => jobs.list(agent?.id)
    .some(job => job.status === 'running' || job.status === 'stopping')
  return liveAgents.some(isAgentBusy) || [undefined, ...liveAgents].some(hasLiveJob)
}

/**
 * Look at everything that runs. Work registered with the workspace is kept apart, because an update may only override
 * ordinary agent and job work.
 * @param ctx - booted Host profile.
 * @param signal - the caller's patience.
 * @returns the roster, whether agents or jobs work, and the merged activity of everybody else.
 */
export async function inspectTasks(ctx: Context, signal: AbortSignal): Promise<RunningTasks> {
  const agents = ctx.get('agents')
  const jobs = ctx.get('jobs')
  const workspaces = ctx.get('workspaceRegistry')
  if (agents === undefined || jobs === undefined || workspaces === undefined) {
    throw /* plain-error: Callers only learn that the check failed. */ new Error('task services are unavailable')
  }
  const roster = agents.list()
  const busy = hasActiveTasks(roster, jobs)
  const activity = await workspaces.activities.inspect(signal)
  return { roster, busy, activity }
}

/**
 * Count the conversations whose agent works or waits for the user, subagents aside. Nothing is started to find out.
 * @param ctx - booted Host profile.
 * @param signal - the caller's patience.
 * @returns how many there are; rejects when the private daemon does not answer.
 */
export async function countRunningChats(ctx: Context, signal: AbortSignal): Promise<number> {
  const embedded = ctx.agents.list().filter(agent => agent.status === 'running' && agent.session.header.origin !== 'subagent')
  return embedded.length + (await ctx.get('oaPaseoRuntime')?.countWorking(signal) ?? 0)
}
