/** Activity of owned descendants, including collapsed rows. */
import { required } from './required.ts'
import type { Forest } from './forest.ts'
import type { Aggregate, Id, Priority, Status } from './types.ts'

const urgency: Record<Priority, number> = { done: 0, unread: 1, running: 2, failed: 3, attention: 4 }

/**
 * Order two states by how pressing they are.
 * @param left One state.
 * @param right The other.
 * @returns Negative when the left one is more pressing.
 */
export function byUrgency(left: Priority, right: Priority): number {
  return urgency[right] - urgency[left]
}

/** Select the highest priority while preserving independent running work.
 * @param status Current session flags.
 * @returns The activity of a leaf.
 */
export function activityOf(status?: Status): Aggregate {
  let priority: Priority = 'done'
  if (status?.pending) priority = 'attention'
  else if (status?.failed) priority = 'failed'
  else if (status?.running) priority = 'running'
  else if (status?.unread) priority = 'unread'
  return { priority, running: status?.running ?? false, descendants: 0, runningAgents: 0, truncated: false }
}

/** Fold one owned child into the parent.
 * @param parent Accumulated parent state.
 * @param child Complete child subtree.
 * @param runningAgent Whether the child itself is a running agent.
 * @returns Combined totals, without counting references.
 */
export function includeChild(parent: Aggregate, child: Aggregate, runningAgent: boolean): Aggregate {
  return {
    priority: urgency[child.priority] > urgency[parent.priority] ? child.priority : parent.priority,
    descendants: parent.descendants + child.descendants + 1,
    running: parent.running || child.running,
    runningAgents: parent.runningAgents + child.runningAgents + Number(runningAgent),
    truncated: parent.truncated || child.truncated,
  }
}

/** Recompute status from the current source, regardless of viewport or expansion.
 * @param forest Owning relationships.
 * @param statuses Independent activity by session.
 * @returns Aggregates keyed by session id.
 */
export function aggregateForest(forest: Forest, statuses: ReadonlyMap<Id, Status>): ReadonlyMap<Id, Aggregate> {
  const result = new Map<Id, Aggregate>()
  for (const id of forest.postorder) {
    let aggregate = activityOf(statuses.get(id))
    for (const child of required(forest.nodes.get(id)).children) {
      if (child.type === 'session') {
        const role = required(forest.nodes.get(child.id)).owner?.role
        const isAgent = role === 'agent' || role === 'logical'
        aggregate = includeChild(aggregate, required(result.get(child.id)), isAgent && statuses.get(child.id)?.running === true)
      } else if (child.type === 'limit') {
        aggregate = { ...aggregate, truncated: true }
      }
    }
    result.set(id, aggregate)
  }
  return result
}
