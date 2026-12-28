/** Shared provider identity and one-time approval policy. */
import { z } from 'zod'
import type { AgentPermissionRequest } from '@getpaseo/protocol/agent-types'
import type { AgentSnapshotPayload } from '@getpaseo/protocol/messages'
import { BackendError } from './errors.ts'
import type { ProviderSelection } from './types.ts'

const reserved = new Set(['copilot', 'opencode', 'pi', 'omp', 'mock', 'mock-slow', 'acp', 'constructor'])

/** An ID can be well formed without being selected in this deployment. */
export const providerId = z.string().max(256).regex(/^[a-z][a-z0-9-]*$/u).refine(id => !reserved.has(id))

/** Only the public identity and model are configurable per selection. */
export const providerSelection = z.strictObject({
  id: providerId,
  family: z.enum(['claude', 'codex']),
  model: z.string().max(256).regex(/^[\w][\w.:+/-]*(?:\[[\w-]+\])?$/u).nullable(),
})

/** @param entries Selected providers in a deployment or public summary.
 * @returns Whether the IDs and families are unambiguous and uniformly built-in or derived.
 */
export function consistentProviders(entries: ProviderSelection[]) {
  const derived = entries.some(entry => entry.id !== entry.family)
  return new Set(entries.map(entry => entry.id)).size === entries.length &&
    new Set(entries.map(entry => entry.family)).size === entries.length &&
    entries.every(entry => derived
      ? entry.id !== 'claude' && entry.id !== 'codex' && entry.model !== null
      : entry.id === entry.family)
}

const selections = z.array(providerSelection).min(1).max(2).refine(consistentProviders)

/** @param input Administrator-selected public identities.
 * @returns Validated selections. The configuration owner must verify derived entries against their source.
 */
export function parseProviderSelections(input: unknown): ProviderSelection[] {
  const result = selections.safeParse(input)
  if (!result.success) throw new BackendError('oa:error.invalid')
  return result.data
}

/** @param selection Trusted deployment entry.
 * @param agent Native outer identity and resolved model.
 * @returns Whether the agent belongs to the selected provider and model.
 */
export function matchesProvider(selection: ProviderSelection, agent: Pick<AgentSnapshotPayload, 'provider' | 'model'>) {
  return selection.id === agent.provider && (selection.model === null || selection.model === agent.model)
}

/** @param selection Trusted deployment entry for the agent.
 * @param agentProvider Native outer provider ID.
 * @param request Pending request from the underlying adapter.
 * @returns Whether a single allow or deny can answer the complete request.
 */
export function supportsPermission(selection: ProviderSelection, agentProvider: string, request: AgentPermissionRequest) {
  if (selection.id !== agentProvider || request.provider !== selection.family ||
      request.kind !== 'tool' || request.mcp || request.actions?.length) return false
  const input = request.input
  if (typeof input?.command !== 'string' || !input.command.trim()) return false
  if (request.provider === 'codex' && request.name === 'CodexBash') {
    return Object.keys(input).every(key => key === 'command' || key === 'cwd')
      && (input.cwd === undefined || typeof input.cwd === 'string')
  }
  return request.provider === 'claude' && request.name === 'Bash' &&
    Object.keys(input).every(key => key === 'command' || key === 'description') &&
    (input.description === undefined || typeof input.description === 'string')
}
