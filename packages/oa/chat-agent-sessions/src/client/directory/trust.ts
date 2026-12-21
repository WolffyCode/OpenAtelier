/**
 * Asking the user about a directory before an agent starts in it. An agent driven by a program runs the hooks and MCP
 * servers a directory brings without asking, so the question comes first and names them.
 */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-approval/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { DirectoryTrust, TrustQuery } from '@openatelier/agent-contracts/public'
import { explained, type Translate } from '../errors.ts'

const KINDS: Readonly<Record<DirectoryTrust['runs'][number]['kind'], string>> = { hook: 'hook', 'mcp-server': 'MCP' }

/** What trusting means for this directory, one fact a line, what is unknown first. */
function consequences({ runs, unreadable }: DirectoryTrust, agent: string, translate: Translate): string {
  const lines = [translate(runs.length > 0 ? 'trust.runsListed' : 'trust.runsOwn', { agent }), translate('trust.scope')]
  if (unreadable.length > 0) lines.unshift(translate('trust.unreadable', { files: unreadable.join(', ') }))
  return lines.join('\n')
}

/**
 * Have the user decide about a directory, in the place of the composer the message was written in.
 * @param ctx - scope with the directory's Remote namespaces mounted.
 * @param draft - conversation the question is shown in.
 * @param query - the directory and the agent about to start there.
 * @param agent - the agent's name in the interface.
 * @param translate - copy of this package.
 * @param signal - withdraws the question.
 * @returns whether the directory is trusted now; rejects with a failure in the user's words.
 */
export async function askTrust(
  ctx: Context, draft: SessionId, query: TrustQuery, agent: string, translate: Translate, signal: AbortSignal,
): Promise<boolean> {
  const { oaAgentCatalog } = ctx.remote
  const found = await oaAgentCatalog.trust(query, signal)
  if (!found.ok) throw explained(found.error, translate)
  const { trusted, runs } = found.value
  if (trusted) return true
  const decision = await ctx.approvalRequests.ask(draft, {
    toolName: 'directory', reason: translate('trust.title'), allowLabel: translate('trust.allow'), signal,
    directory: { label: translate('trust.directory'), path: query.cwd }, description: consequences(found.value, agent, translate),
    ...runs.length === 0 ? {} : { command: runs.map(({ kind, name, command }) => `${KINDS[kind]} ${name}: ${command}`).join('\n') },
  })
  if (decision !== 'allowed-once') return false
  const stored = await oaAgentCatalog.trustDirectory({ hostId: query.hostId, cwd: query.cwd }, signal)
  if (!stored.ok) throw explained(stored.error, translate)
  return true
}
