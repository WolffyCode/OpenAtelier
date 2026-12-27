/** Background work and independent child conversations have separate controls and lifetimes. */
import type { AgentBackgroundWorkItem, AgentSnapshotPayload, ProviderSubagentListPayload } from '@openatelier/backend-contract'
import type { scheduleLocales } from './locales.ts'

interface BackgroundState {
  status: 'loading' | 'stale' | 'ready' | 'error'
  items: readonly AgentBackgroundWorkItem[] | null
  summary?: AgentSnapshotPayload['backgroundWork']
  stopSupported: boolean
  stopping: ReadonlySet<string>
}

/**
 * @param state - The current host snapshot and stop requests in flight, keyed by stop token.
 * @param labels - Localized fallback titles when the host supplied no description or command.
 * @returns Background rows excluding heartbeats, and a count while the list is unavailable.
 */
export function backgroundWork(state: BackgroundState, labels: typeof scheduleLocales.en) {
  const { items, status, summary, stopping, stopSupported } = state
  if (!items) {
    const total = summary?.count ?? 0
    const count = status === 'error' ? total : summary?.runningCount ?? total
    return { rows: [], count }
  }
  const rows = items.filter(item => item.kind !== 'heartbeat').map((item) => {
    const kind = item.kind === 'shell' || item.kind === 'monitor' ? item.kind : 'other'
    const title = item.description ?? item.command ?? labels[`schedule.${kind}`]
    const command = item.command && item.command !== title ? item.command : null
    const pending = !!item.stopToken && stopping.has(item.stopToken)
    const canStop = stopSupported && status === 'ready' && !!item.canStop && !!item.stopToken && !pending
    return { item, kind, title, command, pending, canStop }
  })
  return { rows, count: rows.length }
}

type Child = Pick<AgentSnapshotPayload,
  'id' | 'title' | 'createdAt' | 'status' | 'archivedAt' | 'background' | 'pendingPermissions' |
  'attentionReason' | 'waitingOn' | 'backgroundWork'>
type ProviderChild = ProviderSubagentListPayload['subagents'][number]

function childStatus(child: Child) {
  if (child.pendingPermissions.length || child.attentionReason === 'permission') return 'needsInput'
  if (child.status === 'error') return 'failed'
  if (child.status === 'running') return 'running'
  const waiting = child.waitingOn ?? child.backgroundWork?.runningCount ?? child.backgroundWork?.count ?? 0
  return waiting > 0 ? 'waiting' : 'done'
}

/**
 * @param children - Child conversations belonging to the current parent.
 * @param tasks - CLI subagents reported for that parent, including any nested tasks.
 * @param parentSubagentId - Show only direct descendants of this CLI task when drilling down.
 * @returns Visible children, oldest first. Only independent conversations report pending approvals.
 */
export function subagentRows(children: readonly Child[], tasks: readonly ProviderChild[], parentSubagentId: string | null = null) {
  const agents = parentSubagentId === null ? children : []
  const conversations = agents.filter(child => !child.archivedAt && !child.background).map(child => ({
    kind: 'agent' as const, id: child.id, title: child.title, status: childStatus(child), createdAt: child.createdAt,
  }))
  const providerTasks = tasks.filter(task => !task.archivedAt && (task.parentSubagentId ?? null) === parentSubagentId)
    .map(task => ({
      kind: 'provider' as const, id: task.id, title: task.description?.trim() || task.title,
      subtitle: task.subtitle ?? (task.description?.trim() ? task.title : null), status: task.status, createdAt: task.createdAt,
    }))
  return [...conversations, ...providerTasks].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
}
