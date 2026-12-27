/** Background work and independent child conversations have separate controls and lifetimes. */
import type { AgentBackgroundWorkItem, AgentSnapshotPayload, ProviderSubagentListPayload } from '@openatelier/backend-contract'
import { shownReason } from '../errors.ts'
import type { backgroundLocales } from './locales.ts'

type Copy = typeof backgroundLocales.en
type Stop = { item: AgentBackgroundWorkItem; status: 'pending' | 'failed' }
interface BackgroundState {
  status: 'loading' | 'stale' | 'ready' | 'error'
  items: readonly AgentBackgroundWorkItem[] | null
  summary?: AgentSnapshotPayload['backgroundWork']
  stopSupported: boolean
  stops: ReadonlyMap<string, Stop>
}

/**
 * @param state - Stop attempts by item id and the latest items, which own the current stop tokens.
 * @param labels - Localized titles, actions and status messages.
 * @returns Tasks without heartbeats, retaining failed stops until dismissed even if the task disappeared.
 */
export function backgroundWork(state: BackgroundState, labels: Copy) {
  const { items, status, summary, stops, stopSupported } = state
  const live = new Map(items?.filter(item => item.kind !== 'heartbeat').map(item => [item.id, item]))
  const visible = new Map(live)
  for (const { item, status: stop } of stops.values()) {
    if (stop === 'failed' && !live.has(item.id)) visible.set(item.id, item)
  }
  const rows = [...visible.values()].map((item) => {
    const kind = item.kind === 'shell' || item.kind === 'monitor' ? item.kind : 'other'
    const title = item.description ?? item.command ?? labels[`background.${kind}`]
    const command = item.command && item.command !== title ? item.command : null
    const stop = stops.get(item.id)?.status
    const pending = stop === 'pending'
    const canStop = live.has(item.id) && stopSupported && status === 'ready' && !!item.canStop && !!item.stopToken && !pending
    let action = canStop ? labels['background.stop'] : null
    let detail = labels[`background.${kind}`]
    if (pending) detail = labels['background.stopping']
    if (stop === 'failed') {
      detail = live.has(item.id) ? labels['background.stopFailed'] : labels['background.notRunning']
      if (canStop) action = labels['background.stopAgain']
      if (!live.has(item.id)) action = labels['background.close']
    }
    return { item, kind, title, command, pending, canStop, action, detail }
  })
  const count = items ? rows.length : summary?.runningCount ?? 0
  const pill = status === 'error' ? labels['background.loadFailed'] : labels['background.background'].replace('{count}', String(count))
  return { rows, count, pill, retry: status === 'error' ? labels['background.retry'] : null }
}

type Child = Pick<AgentSnapshotPayload,
  'id' | 'title' | 'createdAt' | 'status' | 'archivedAt' | 'background' | 'pendingPermissions' |
  'lastError' | 'waitingOn' | 'backgroundWork'>
type ProviderChild = ProviderSubagentListPayload['subagents'][number]
const order = ['needsInput', 'question', 'failed', 'running', 'waiting', 'canceled', 'done'] as const
type Status = typeof order[number]

function childStatus(child: Child): Status {
  if (child.pendingPermissions.length) {
    return child.pendingPermissions.every(request => request.kind === 'question') ? 'question' : 'needsInput'
  }
  if (child.status === 'error') return 'failed'
  if (child.status === 'running' || child.status === 'initializing') return 'running'
  if ((child.waitingOn ?? 0) > 0 || (child.backgroundWork?.count ?? 0) > 0) return 'waiting'
  return 'done'
}

/**
 * @param children - Independent conversations belonging to the current parent.
 * @param tasks - CLI subagents reported for that parent, including nested tasks.
 * @param labels - Status text and the actions that open an independent child conversation.
 * @param parentSubagentId - Show only direct descendants of this CLI task when drilling down.
 * @returns Status groups in priority order and the counts to show in the pill.
 */
export function subagentRows(
  children: readonly Child[], tasks: readonly ProviderChild[], labels: Copy, parentSubagentId: string | null = null,
) {
  const agents = parentSubagentId === null ? children : []
  const conversations = agents.filter(child => !child.archivedAt && !child.background).map((child) => {
    const status = childStatus(child)
    let action: string | null = null
    if (status === 'needsInput') action = labels['background.approve']
    if (status === 'question') action = labels['background.answer']
    return {
      kind: 'agent' as const, id: child.id, title: child.title, createdAt: child.createdAt, status, action,
      error: status === 'failed' && child.lastError ? shownReason({ message: child.lastError }) : undefined,
    }
  })
  const providerTasks = tasks.filter(task => !task.archivedAt && (task.parentSubagentId ?? null) === parentSubagentId)
    .map(task => ({
      kind: 'provider' as const, id: task.id, title: task.description?.trim() || task.title,
      subtitle: task.subtitle ?? (task.description?.trim() ? task.title : null),
      status: task.status === 'completed' ? 'done' as const : task.status, createdAt: task.createdAt,
    }))
  const rows = [...conversations, ...providerTasks].sort((a, b) =>
    order.indexOf(a.status) - order.indexOf(b.status) || Date.parse(a.createdAt) - Date.parse(b.createdAt))
  const counts = order.flatMap((status) => {
    if (status === 'done') return []
    const count = rows.filter(row => row.status === status).length
    return count ? [{ count, label: labels[`background.${status}`] }] : []
  })
  const total = rows.length && !counts.length ? labels['background.children'].replace('{count}', String(rows.length)) : null
  return { rows, counts, total }
}
