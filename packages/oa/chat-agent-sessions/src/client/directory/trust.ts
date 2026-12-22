/**
 * Asking the user about a directory before an agent starts in it. An agent driven by a program runs the hooks and MCP
 * servers a directory brings without asking, so the question comes first and names them.
 */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-approval/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { AgentId, DirectoryTrust, SessionEntry, TrustQuery } from '@openatelier/agent-contracts/public'
import { explained, type Translate } from '../errors.ts'
import type { AskTrust } from '../service.ts'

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

/** What must not be missed: which keys of the agent's environment go to what runs there, and who may act without asking. */
function cautions({ runs, widens }: DirectoryTrust, translate: Translate): string {
  const handedOver = runs.flatMap(({ command, takes = [] }) => {
    const secrets = takes.filter(taken => taken.isSecret).map(taken => taken.name)
    return secrets.length === 0 ? [] : [translate('trust.takesSecret', { names: secrets.join(', '), command })]
  })
  const unasked = widens.filter(({ mayActUnasked }) => mayActUnasked === true).map(({ name }) => translate('trust.unasked', { name }))
  return [...handedOver, ...unasked].join('\n')
}

/** What trusting means for this directory, one fact a line, what is unknown first. */
function consequences({ runs, unreadable, plugins }: DirectoryTrust, translate: Translate): string {
  const lines: string[] = []
  const unread = plugins.filter(plugin => !plugin.readable).map(plugin => plugin.name)
  if (unread.length > 0) lines.push(translate('trust.pluginsUnread', { names: unread.join(', ') }))
  if (unreadable.length > 0) lines.push(translate('trust.unreadable', { files: unreadable.join(', ') }))
  const hasList = runs.length > 0 || plugins.length > 0
  lines.push(translate(hasList ? 'trust.runsListed' : 'trust.runsOwn'), translate('trust.scope'))
  return lines.join('\n')
}

/**
 * Have the user decide about a directory before anything starts there.
 * @param ctx - scope with the directory's Remote namespaces mounted.
 * @param subject - the directory, and the agent with its name in the interface.
 * @param ask - shows the question and gives the answer.
 * @param translate - copy of this package.
 * @param signal - stops asking the Host.
 * @returns whether the directory is trusted now; rejects with a failure in the user's words.
 */
export async function askTrust(
  ctx: Context, { query, agent }: { readonly query: TrustQuery; readonly agent: string }, ask: AskTrust, translate: Translate,
  signal?: AbortSignal,
): Promise<boolean> {
  const { oaAgentCatalog } = ctx.remote
  const found = await oaAgentCatalog.trust(query, signal)
  if (!found.ok) throw explained(found.error, translate)
  if (found.value.trusted) return true
  const translateFor: Translate = (key, params) => translate(key, { agent, ...params })
  const isTrusted = await ask({
    title: translate('trust.title'), directory: query.cwd, runs: listOf(found.value, translate),
    caution: cautions(found.value, translate), consequences: consequences(found.value, translateFor), allowLabel: translate('trust.allow'),
  })
  if (!isTrusted) return false
  const stored = await oaAgentCatalog.trustDirectory({ hostId: query.hostId, cwd: query.cwd, shown: found.value.shown }, signal)
  // The card was out of date by then: the user decides on a new one, not on what was not shown.
  const failure: string | undefined = stored.ok ? undefined : stored.error.code
  if (failure === STALE) return askTrust(ctx, { query, agent }, ask, translate, signal)
  if (!stored.ok) throw explained(stored.error, translate)
  return true
}

/** What the Host answers a decision on a card that no longer shows all the agent would take. */
const STALE = 'oa/stale'

/** What a Session refuses with when its directory brings files the user has not agreed to. */
export const UNTRUSTED = 'oa/untrusted'

/** Asks again for conversations that started already: their directory, or one above it, may bring more than it did then. */
export class SessionTrust {
  /** One question per conversation, however many things wait for its answer. */
  private readonly asking = new Map<SessionId, Promise<boolean>>()

  /**
   * @param ctx - scope with the approval service and the directory's Remote namespaces.
   * @param entryOf - a conversation of the directory.
   * @param nameOf - an agent's name in the interface.
   * @param translate - copy of this package.
   */
  constructor(
    private readonly ctx: Context, private readonly entryOf: (session: SessionId) => SessionEntry | undefined,
    private readonly nameOf: (agent: AgentId) => string, private readonly translate: Translate,
  ) {}

  /**
   * Have the user decide in the conversation.
   * @param session - the conversation.
   * @returns whether its directory is trusted now; rejects with a failure in the user's words.
   */
  ask(session: SessionId): Promise<boolean> {
    const running = this.asking.get(session)
    if (running !== undefined) return running
    const entry = this.entryOf(session)
    if (entry === undefined) return Promise.resolve(false)
    const answer = askTrust(this.ctx, this.subjectOf(entry, entry.cwd), inConversation(this.ctx, session, this.translate), this.translate)
      .finally(() => { this.asking.delete(session) })
    this.asking.set(session, answer)
    return answer
  }

  /**
   * Make a call that may start the agent, once more after the user agreed to what its directories bring.
   * @param session - the conversation it is for.
   * @param call - the call, which changes nothing where it is refused for that.
   * @param added - a directory the call adds to the conversation. It is asked about first, since it is the one the user
   * just named; the conversation's own is asked about too, where it brings more than was trusted.
   * @returns what it gave; the refusal when the user did not agree.
   */
  async retry<T>(session: SessionId, call: () => Promise<RemoteResult<T>>, added?: string): Promise<RemoteResult<T>> {
    const first = await call()
    const code: string | undefined = first.ok ? undefined : first.error.code
    if (code !== UNTRUSTED) return first
    const isAddedTrusted = added === undefined || await this.askAbout(session, added)
    if (!isAddedTrusted || !await this.ask(session)) return first
    return call()
  }

  /**
   * Have the user decide in the conversation on another directory it is to work in.
   * @param session - the conversation.
   * @param directory - the directory.
   * @returns whether it is trusted now; rejects with a failure in the user's words.
   */
  private askAbout(session: SessionId, directory: string): Promise<boolean> {
    const entry = this.entryOf(session)
    if (entry === undefined) return Promise.resolve(false)
    return askTrust(this.ctx, this.subjectOf(entry, directory), inConversation(this.ctx, session, this.translate), this.translate)
  }

  /** The connection goes along, since one with a configuration directory of its own keeps a trust of its own. */
  private subjectOf({ ref: { hostId }, agentId, supplierId }: SessionEntry, cwd: string) {
    return { query: { hostId, agentId, cwd, ...supplierId === undefined ? {} : { supplierId } }, agent: this.nameOf(agentId) }
  }
}

/**
 * Ask in the composer's place of a conversation, as an agent's own requests are.
 * @param ctx - scope with the approval service.
 * @param session - the conversation, started or not.
 * @param translate - copy of this package.
 * @param signal - withdraws the question.
 * @returns the way to ask.
 */
export function inConversation(ctx: Context, session: SessionId, translate: Translate, signal?: AbortSignal): AskTrust {
  return async ({ title, directory, runs, caution, consequences: description, allowLabel }) => {
    const { decision } = await ctx.approvalRequests.ask(session, {
      toolName: 'directory', reason: title, allowLabel, ...signal === undefined ? {} : { signal },
      location: { label: translate('trust.directory'), path: directory }, description, ...runs === '' ? {} : { command: runs },
      ...caution === '' ? {} : { caution },
    })
    return decision === 'allowed-once'
  }
}
