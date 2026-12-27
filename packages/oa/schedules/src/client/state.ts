/** Host data used to invalidate schedules and render in-flight edits. */
import type { AgentSnapshotPayload, BackendCalls } from '@openatelier/backend-contract'

/** A summary returned by the host, without the run log. */
export type Schedule = Awaited<ReturnType<BackendCalls['schedule.list']>>['schedules'][number]
/** The host does not publish individual schedule changes. Its agent snapshots signal heartbeat activity. */
export type Agents = ReadonlyMap<string, AgentSnapshotPayload>
/** Operations on one existing schedule. */
export type Action = 'pause' | 'resume' | 'runNow' | 'update' | 'delete'

function waiting(agent?: AgentSnapshotPayload): number {
  const work = agent?.backgroundWork
  if (!work) return 0
  return work.count - (work.runningCount ?? work.count)
}

/**
 * @param previous - Last conversation directory.
 * @param current - New directory on the same host.
 * @param schedules - Current schedules, including paused ones.
 * @returns Whether a heartbeat may have changed between snapshots.
 */
export function heartbeatChanged(previous: Agents, current: Agents, schedules: readonly Schedule[]): boolean {
  for (const [id, agent] of current) {
    const old = previous.get(id)
    if (agent === old) continue
    if (waiting(old) !== waiting(agent)) return true
    if (!old || (old.status === 'running') === (agent.status === 'running')) continue
    if (schedules.some(({ target }) => target.type === 'agent' && target.agentId === id)) return true
  }
  for (const [id, agent] of previous) if (!current.has(id) && waiting(agent)) return true
  return false
}

/**
 * @param schedules - Latest successful host result.
 * @param pending - One in-flight action per id.
 * @returns The provisional rows. The host alone supplies the next time on resume and the outcome of a manual run.
 */
export function visibleSchedules(schedules: readonly Schedule[], pending: ReadonlyMap<string, Action>): readonly Schedule[] {
  if (!pending.size) return schedules
  return schedules.flatMap((schedule): Schedule[] => {
    const action = pending.get(schedule.id)
    if (action === 'delete') return []
    if (action === 'pause') return [{ ...schedule, status: 'paused', nextRunAt: null }]
    if (action === 'resume') return [{ ...schedule, status: 'active', pausedAt: null, nextRunAt: null }]
    return [schedule]
  })
}
