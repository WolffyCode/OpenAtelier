/** Translate daemon search results to native prompt attachments at the provider. */
import { ForgeSearchItemSchema } from '@getpaseo/protocol/messages'
import type { ForgeBlock, ForgeSearch } from '@openatelier/agent-contracts/public'
import type { PaseoClient } from './client.ts'

function reference(value: unknown): ForgeBlock[] {
  const parsed = ForgeSearchItemSchema.safeParse(value)
  if (!parsed.success) return []
  const { kind, forge = 'github', number, title, url, body, projectPath, baseRefName, headRefName } = parsed.data
  if (forge !== 'github' || !URL.canParse(url) || new URL(url).protocol !== 'https:') return []
  const fields = { forge, number, title, url, body, projectPath }
  if (kind === 'issue') return [{ type: 'forge_issue', mimeType: 'application/paseo-forge-issue', ...fields }]
  return [{ type: 'forge_change_request', mimeType: 'application/paseo-forge-change-request', ...fields, baseRefName, headRefName }]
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
