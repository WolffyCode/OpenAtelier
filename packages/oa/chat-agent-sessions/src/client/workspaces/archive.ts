/** Decide scope separately from inspection and confirmation of irreversible losses. */
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import { shownReason } from '../errors.ts'
import type { AgentSnapshotPayload, BackendCalls, HostBackend } from '@openatelier/backend-contract'
import type { WorkspaceWords } from './locales.ts'

type Workspace = Pick<NonNullable<Awaited<ReturnType<BackendCalls['workspace.create']>>['workspace']>,
  'id' | 'projectId' | 'worktreeSlug' | 'branch'>
type Agent = Pick<AgentSnapshotPayload, 'id' | 'workspaceId' | 'archivedAt'> & { readonly parent?: string }
type Archived = Awaited<ReturnType<BackendCalls['workspace.archive']>>
type Warning = NonNullable<Archived['warnings']>[number]

interface Group { id: string; chats: OaSessionId[] }
interface Plan { chats: OaSessionId[]; workspaces: Group[] }
interface Loss { workspaceId: string; warnings: Warning[] }
type Decision = 'delete' | 'chats' | 'cancel'
interface ArchiveInput {
  host: HostBackend
  plan: Plan
  /** Read all agents again, including background conversations. An incomplete list yields a chat-only plan. */
  latestPlan(): Plan | Promise<Plan>
  words: WorkspaceWords
  confirm(losses: readonly Loss[]): Promise<Decision>
}
interface Receipt {
  chats: OaSessionId[]
  workspaces: string[]
  removedDirectories: string[]
  /** The fresh scope no longer permits deleting these workspaces. */
  keptWorkspaces: string[]
  untouched?: { workspaces: string[]; chats: OaSessionId[] }
  leftBehind: { workspaceId: string; message: string }[]
  cancelled: boolean
  /** A write was dispatched but the reply was lost. Everything after this item stays untouched. */
  unknown?: { id: string; message: string }
  failure?: { workspaceId: string; message: string }
}

/** @param workspace - descriptor from the host.
 * @returns whether the host owns the folder. Git worktree membership alone conveys no ownership.
 */
export function isOwned(workspace: Pick<Workspace, 'projectId' | 'worktreeSlug'>): boolean {
  return Boolean(workspace.worktreeSlug) || workspace.projectId === null
}

/** @param ids - conversations selected for archive.
 * @param agents - complete, fresh list including background agents, with same-host parents resolved, or undefined.
 * @param workspaces - complete workspace list, or undefined if incomplete.
 * @returns only last-conversation managed workspaces may be removed. Clear always supplies a chat-only plan.
 */
export function archivePlan(ids: readonly OaSessionId[], agents?: readonly Agent[], workspaces?: readonly Workspace[]): Plan {
  const unique = [...new Set(ids)]
  if (!agents || !workspaces) return { chats: unique, workspaces: [] }
  const byId = new Map(agents.map(agent => [agent.id, agent]))
  const owned = new Set(workspaces.filter(isOwned).map(item => item.id))
  const groups = new Map<string, Group>()
  const chats: OaSessionId[] = []
  for (const id of unique) {
    const agent = byId.get(id)
    const workspace = agent?.workspaceId
    if (!workspace || !owned.has(workspace) || agent.archivedAt) {
      chats.push(id)
      continue
    }
    const group = groups.get(workspace) ?? { id: workspace, chats: [] }
    group.chats.push(id)
    groups.set(workspace, group)
  }
  const selected = new Set<string>(unique)
  const occupied = new Set<string>()
  for (const agent of agents) {
    if (!agent.workspaceId || agent.archivedAt || selected.has(agent.id)) continue
    if (hasSelectedAncestor(agent, byId, selected)) continue
    occupied.add(agent.workspaceId)
  }
  const whole: Group[] = []
  for (const group of groups.values()) {
    if (occupied.has(group.id)) chats.push(...group.chats)
    else whole.push(group)
  }
  return { chats, workspaces: whole }
}

function hasSelectedAncestor(agent: Agent, byId: ReadonlyMap<string, Agent>, selected: ReadonlySet<string>): boolean {
  const seen = new Set([agent.id])
  let next = agent.parent
  while (next && !seen.has(next)) {
    const parent = byId.get(next)
    if (!parent || parent.workspaceId !== agent.workspaceId) return false
    if (selected.has(next)) return true
    seen.add(next)
    next = parent.parent
  }
  return false
}

/** @param warning - one server check, including unknown plugin warnings.
 * @param branch - branch kept after deleting the checkout.
 * @param words - localized loss notices.
 * @returns a notice with actual counts, falling back to the original message when details are missing.
 */
export function warningText(warning: Warning, branch: string | null | undefined, words: WorkspaceWords): string {
  const { code, params = {} } = warning
  const message = shownReason(warning)
  const { files, additions, deletions, count, entries } = params
  if (!code) return message
  switch (code) {
    case 'worktree.uncommitted_changes': {
      let changes = message
      if (typeof files === 'number' && typeof additions === 'number' && typeof deletions === 'number') {
        changes = words.changes(files, additions, deletions)
      }
      return branch ? changes + words.keepBranch(branch) : changes
    }
    case 'agents.running':
      if (typeof count === 'number') return words.running(count)
      break
    case 'directory.not_empty':
      if (typeof entries === 'number') return words.contents(entries)
      break
    case 'check_failed':
      return words.unchecked(message)
  }
  return message
}

async function inspect({ host, plan, words }: ArchiveInput): Promise<Loss[]> {
  const ids = plan.workspaces.map(group => group.id)
  if (!ids.length) return []
  let inspection
  try {
    inspection = await host.workspace.checkArchive(ids)
  } catch (error) {
    if (!(error instanceof Error)) throw error
    return ids.map(workspaceId => ({ workspaceId, warnings: [{ code: 'check_failed', message: shownReason(error) }] }))
  }
  const byId = new Map(inspection.results.map(item => [item.workspaceId, item]))
  const losses: Loss[] = []
  for (const workspaceId of ids) {
    const item = byId.get(workspaceId)
    const error = inspection.error ?? (item ? item.error : words.missingCheck)
    const warnings = [...item?.warnings ?? []]
    if (error) warnings.push({ code: 'check_failed', message: shownReason({ message: error }) })
    if (warnings.length) losses.push({ workspaceId, warnings })
  }
  return losses
}

class ListUnread extends /* plain-error: Only distinguishes an inspection from a dispatched write inside archive. */ Error {}

async function stillWhole(input: ArchiveInput, group: Group): Promise<boolean> {
  let latest: Plan
  try {
    latest = await input.latestPlan()
  } catch (error) {
    if (!(error instanceof Error)) throw error
    throw new ListUnread(shownReason(error))
  }
  const current = latest.workspaces.find(item => item.id === group.id)
  if (!current || current.chats.length !== group.chats.length) return false
  const selected = new Set(group.chats)
  return current.chats.every(id => selected.has(id))
}

function stopped(plan: Plan, receipt: Receipt, beforeWrite = false): Receipt {
  const handled = new Set<string>([...receipt.workspaces, ...receipt.chats])
  if (receipt.unknown) handled.add(receipt.unknown.id)
  if (receipt.failure && !beforeWrite) handled.add(receipt.failure.workspaceId)
  const remaining = plan.workspaces.filter(group => !handled.has(group.id))
  const chats = [...plan.chats, ...remaining.flatMap(group => group.chats)].filter(id => !handled.has(id))
  return { ...receipt, untouched: { workspaces: remaining.map(group => group.id), chats } }
}

/** @param input - selected scope, backend, and the single batch question or a changed warning.
 * @returns completed operations, including partial progress on a cancellation or server refusal.
 */
export async function archive(input: ArchiveInput): Promise<Receipt> {
  const { host, plan, words } = input
  const receipt: Receipt = {
    chats: [], workspaces: [], removedDirectories: [], keptWorkspaces: [], leftBehind: [], cancelled: false,
  }
  const losses = await inspect(input)
  let decision: Decision = losses.length ? await input.confirm(losses) : 'delete'
  if (decision === 'cancel') return stopped(plan, { ...receipt, cancelled: true })
  const chats = [...plan.chats]
  for (const group of plan.workspaces) {
    let accepted = losses.find(item => item.workspaceId === group.id)?.warnings
    let result: Archived | undefined
    while (decision === 'delete') {
      // A confirmation can stay open while more files change. Recheck after every answer.
      try {
        if (!await stillWhole(input, group)) break
        result = await host.workspace.archive(group.id)
        if (!result.warnings?.length) break
        if (accepted && JSON.stringify(accepted) === JSON.stringify(result.warnings)) {
          result = undefined
          if (await stillWhole(input, group)) result = await host.workspace.archive(group.id, undefined, { force: true })
          break
        }
      } catch (error) {
        if (error instanceof ListUnread) {
          return stopped(plan, { ...receipt, failure: { workspaceId: group.id, message: shownReason(error) } }, true)
        }
        if (!(error instanceof Error)) throw error
        return stopped(plan, { ...receipt, unknown: { id: group.id, message: shownReason(error) } })
      }
      accepted = result.warnings
      decision = await input.confirm([{ workspaceId: group.id, warnings: accepted }])
      result = undefined
    }
    if (decision === 'cancel') return stopped(plan, { ...receipt, cancelled: true })
    if (!result) {
      if (decision === 'delete') receipt.keptWorkspaces.push(group.id)
      chats.push(...group.chats)
      continue
    }
    if (result.error || result.warnings?.length || !result.archivedAt) {
      const message = result.error ?? result.warnings?.[0]?.message ?? words.missingCheck
      return stopped(plan, { ...receipt, failure: { workspaceId: group.id, message: shownReason({ message }) } })
    }
    receipt.workspaces.push(group.id)
    if (result.removedDirectory) receipt.removedDirectories.push(group.id)
    if (result.directoryLeftBehind) {
      const reason = shownReason({ message: result.directoryLeftBehind.reason })
      receipt.leftBehind.push({ workspaceId: group.id, message: words.leftBehind(reason) })
    }
  }
  for (const id of chats) {
    try {
      await host.agents.archive(id)
    } catch (error) {
      if (!(error instanceof Error)) throw error
      return stopped(plan, { ...receipt, unknown: { id, message: shownReason(error) } })
    }
    receipt.chats.push(id)
  }
  return receipt
}
