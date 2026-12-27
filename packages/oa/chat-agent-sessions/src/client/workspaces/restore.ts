/** Recovery checks never change a workspace. Only an explicit restore runs either write. */
import { shownReason } from '../errors.ts'
import type { AgentSnapshotPayload, BackendCalls, HostBackend } from '@openatelier/backend-contract'
import type { WorkspaceWords } from './locales.ts'

type Agent = Pick<AgentSnapshotPayload, 'id' | 'workspaceId'>
type Recovery = Awaited<ReturnType<BackendCalls['workspace.checkRestore']>>
type Plan =
  | { kind: 'agent' }
  | { kind: 'workspace'; workspaceId: string; message?: string }
  | { kind: 'unavailable' | 'retry'; message: string }

function reasonOf(state: Extract<Recovery, { kind: 'unavailable' }>, words: WorkspaceWords): string {
  switch (state.reason) {
    case 'project_not_found':
    case 'project_directory_missing':
    case 'workspace_directory_missing':
      return words[state.reason]
    default:
      return shownReason(state)
  }
}

/** @param host - selected backend.
 * @param agent - archived conversation.
 * @param active - ids from the active workspace list.
 * @param words - localized recovery notices.
 * @returns the available action or the reason to hide or retry it.
 */
export async function checkRestore(host: HostBackend, agent: Agent, active: ReadonlySet<string>, words: WorkspaceWords): Promise<Plan> {
  const { workspaceId } = agent
  if (!workspaceId || active.has(workspaceId)) return { kind: 'agent' }
  let state: Recovery
  try {
    state = await host.workspace.checkRestore(workspaceId)
  } catch (error) {
    if (!(error instanceof Error)) throw error
    return { kind: 'retry', message: shownReason(error) }
  }
  if (state.kind === 'unavailable') {
    if (state.reason === 'workspace_not_archived') return { kind: 'agent' }
    return { kind: 'unavailable', message: reasonOf(state, words) }
  }
  const plan = { kind: 'workspace', workspaceId } as const
  if (state.action === 'restore') return { ...plan, message: words.restore(state.branch) }
  if (state.action === 'recreate_directory') return { ...plan, message: words.recreate }
  return plan
}

/** @param host - selected backend.
 * @param agent - conversation to bring back.
 * @param active - current workspace ids, refreshed on each attempt.
 * @param words - localized recovery notices.
 * @returns the outcome. Write failures reject with the original error so a retry can start with a fresh inspection.
 */
export async function restore(host: HostBackend, agent: Agent, active: ReadonlySet<string>, words: WorkspaceWords) {
  const plan = await checkRestore(host, agent, active, words)
  if (plan.kind === 'workspace') {
    await host.workspace.restore(plan.workspaceId)
    const current = await host.agents.get({ agentId: agent.id })
    if (!current) return { kind: 'missing' } as const
    if (!current.agent.archivedAt) return { kind: 'restored' } as const
  } else if (plan.kind !== 'agent') {
    return plan
  }
  await host.agents.unarchive(agent.id)
  return { kind: 'restored' } as const
}
