/** Translate daemon search results to native prompt attachments at the provider. */
import { AgentAttachmentSchema, ForgeSearchItemSchema } from '@getpaseo/protocol/messages'
import type { JsonValue } from '@getpaseo/protocol/agent-types'
import type { ForgeBlock, ForgeSearch, PromptBlock } from '@openatelier/agent-contracts/public'
import { marked } from './marks.ts'
import type { AgentSnapshot, PaseoClient } from './client.ts'

function reference(value: unknown): ForgeBlock[] {
  const parsed = ForgeSearchItemSchema.safeParse(value)
  if (!parsed.success) return []
  const { kind, forge = 'github', number, title, url, body, projectPath, baseRefName, headRefName } = parsed.data
  if (forge !== 'github' || !URL.canParse(url) || new URL(url).protocol !== 'https:') return []
  const fields = { forge, number, title, url, ...body && { body }, ...projectPath && { projectPath } }
  if (kind === 'issue') return [{ type: 'forge_issue', mimeType: 'application/paseo-forge-issue', ...fields }]
  return [{
    type: 'forge_change_request', mimeType: 'application/paseo-forge-change-request', ...fields,
    ...baseRefName && { baseRefName }, ...headRefName && { headRefName },
  }]
}

/** Search the repository of the current draft or conversation.
 * @param client Connected daemon.
 * @param cwd Working directory selected by the user.
 * @param query Search words or a link.
 * @returns Ready-to-send resources or a reason the search was unavailable.
 */
export async function searchForge(client: Pick<PaseoClient, 'searchForge'>, cwd: string, query: string): Promise<ForgeSearch> {
  if (!client.searchForge) return { items: [], problem: 'unsupported' }
  const { items, authState, error } = await client.searchForge({ cwd, query, limit: 20 })
  if (authState === 'cli_missing' || authState === 'unauthenticated' || authState === 'no_remote') return { items: [], problem: authState }
  if (error || authState === 'error') return { items: [], problem: 'error' }
  const found = items.flatMap(reference)
  if (items.length && !found.length) return { items: [], problem: 'unsupported' }
  return { items: found }
}

const forgePrefix = 'oa.forge.'

/** Keep the resource identity, without private issue bodies, for history pages that carry only prompt text.
 * @param metadata Current marks.
 * @param id Delivery id.
 * @param prompt Original structured blocks.
 * @returns A bounded metadata patch for a prompt with references.
 */
export function forgeMark(metadata: AgentSnapshot['metadata'], id: string, prompt: readonly PromptBlock[]): Record<string, JsonValue> | undefined {
  const links = prompt.flatMap((block) => {
    if (block.type !== 'forge_issue' && block.type !== 'forge_change_request') return []
    const { type, mimeType, forge, url, number, title, projectPath } = block
    return [{ type, mimeType, forge, url, number, title, ...projectPath && { projectPath } }]
  })
  return links.length === 0 ? undefined : marked(metadata, forgePrefix, id, links)
}

/** Read back only native forge references.
 * @param metadata The agent whose rows are shown.
 * @param id Delivery id.
 * @returns Its references, in attachment order.
 */
export function referencesIn(metadata: AgentSnapshot['metadata'], id: string): ForgeBlock[] {
  const kept = metadata?.[forgePrefix + id]
  if (!Array.isArray(kept)) return []
  return kept.flatMap((value) => {
    const parsed = AgentAttachmentSchema.safeParse(value)
    if (!parsed.success) return []
    const block = parsed.data
    return block.type === 'forge_issue' || block.type === 'forge_change_request' ? [block] : []
  })
}
