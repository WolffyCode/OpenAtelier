/**
 * Asking the user about a directory before an agent starts in it. An agent driven by a program runs the hooks and MCP
 * servers a directory brings without asking, so the question comes first and names them.
 */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-approval/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { DirectoryTrust, TrustQuery } from '@openatelier/agent-contracts/public'
import { explained, type Translate } from '../errors.ts'

type Run = DirectoryTrust['runs'][number]

/** Everything the agent would run there on its own, one a line, what a plugin brings below that plugin; then what is let through. */
function listOf({ runs, plugins, widens }: DirectoryTrust, translate: Translate): string {
  const kinds: Readonly<Record<Run['kind'], string>> = { hook: 'hook', 'mcp-server': 'MCP', command: translate('trust.command') }
  const linesOf = ({ kind, name, command, variables = [], takes = [] }: Run): string[] => [
    `${kinds[kind]} ${name}: ${command}`, ...variables.map(variable => `  ${variable.name}=${variable.value}`),
    ...takes.length === 0 ? [] : [`  ${translate('trust.takes', { names: takes.map(taken => taken.name).join(', ') })}`],
  ]
  const pluginLines = plugins.flatMap(({ name, readable }) => [
    translate(readable ? 'trust.plugin' : 'trust.pluginUnread', { name }),
    ...runs.filter(run => run.plugin === name).flatMap(linesOf).map(line => `  ${line}`),
  ])
  const ran = [...runs.filter(run => run.plugin === undefined).flatMap(linesOf), ...pluginLines]
  if (widens.length === 0) return ran.join('\n')
  const widened = [translate('trust.widens'), ...widens.map(({ name, value }) => `  ${name}: ${value}`)]
  return [...ran, ...ran.length === 0 ? [] : [''], ...widened].join('\n')
}

/** What trusting means for this directory, one fact a line, keys it hands out and what is unknown first. */
function consequences({ runs, unreadable, plugins }: DirectoryTrust, translate: Translate): string {
  const lines: string[] = []
  for (const { command, takes = [] } of runs) {
    const secrets = takes.filter(taken => taken.isSecret).map(taken => taken.name)
    if (secrets.length > 0) lines.push(translate('trust.takesSecret', { names: secrets.join(', '), command }))
  }
  const unread = plugins.filter(plugin => !plugin.readable).map(plugin => plugin.name)
  if (unread.length > 0) lines.push(translate('trust.pluginsUnread', { names: unread.join(', ') }))
  if (unreadable.length > 0) lines.push(translate('trust.unreadable', { files: unreadable.join(', ') }))
  const hasList = runs.length > 0 || plugins.length > 0
  lines.push(translate(hasList ? 'trust.runsListed' : 'trust.runsOwn'), translate('trust.scope'))
  return lines.join('\n')
}

/** A directory an agent is about to start in, and where the user is asked about it. */
export interface TrustQuestion {
  /** Conversation whose composer place shows the question. */
  readonly draft: SessionId
  readonly query: TrustQuery
  /** The agent's name in the interface. */
  readonly agent: string
}

/**
 * Have the user decide about a directory before anything starts there.
 * @param ctx - scope with the directory's Remote namespaces mounted.
 * @param question - what is asked, and where.
 * @param translate - copy of this package.
 * @param signal - withdraws the question.
 * @returns whether the directory is trusted now; rejects with a failure in the user's words.
 */
export async function askTrust(
  ctx: Context, { draft, query, agent }: TrustQuestion, translate: Translate, signal: AbortSignal,
): Promise<boolean> {
  const { oaAgentCatalog } = ctx.remote
  const found = await oaAgentCatalog.trust(query, signal)
  if (!found.ok) throw explained(found.error, translate)
  if (found.value.trusted) return true
  const translateFor: Translate = (key, params) => translate(key, { agent, ...params })
  const command = listOf(found.value, translate)
  const { decision } = await ctx.approvalRequests.ask(draft, {
    toolName: 'directory', reason: translate('trust.title'), allowLabel: translate('trust.allow'), signal,
    location: { label: translate('trust.directory'), path: query.cwd }, description: consequences(found.value, translateFor),
    ...command === '' ? {} : { command },
  })
  if (decision !== 'allowed-once') return false
  const stored = await oaAgentCatalog.trustDirectory({ hostId: query.hostId, cwd: query.cwd, shown: found.value.shown }, signal)
  if (!stored.ok) throw explained(stored.error, translate)
  return true
}
