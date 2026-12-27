/** The agents there are, what is left of their accounts, and their conversations from outside OpenAtelier. */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { AccountLimit, AgentEntry, ImportableSession } from '@openatelier/agent-contracts/public'
import { explained, problemOf } from '../errors.ts'
import type { WindowParts } from '../window-parts.ts'

/** This part of `ctx.agentSessions`. */
export interface AgentsService {
  /** Every agent that is there, in the Host's order; one that is `unlisted` is not to be offered. Empty while {@link known} is. */
  readonly agents: HostObservable<readonly AgentEntry[]>
  /**
   * The same with the ones the user removed, to name and draw the agents of earlier conversations. Empty until the directory
   * answered, and without a directory.
   */
  readonly known: HostObservable<readonly AgentEntry[]>
  /**
   * Say why an agent cannot start a conversation now.
   * @param agent - one of {@link agents}.
   * @returns the reason in the interface's language, or undefined when it can.
   */
  problemOf(agent: AgentEntry): string | undefined
  /**
   * Ask what is left of the allowances of the account a conversation runs on.
   * @param session - one of {@link sessions}.
   * @returns the allowances, none while no conversation runs on the account, and undefined when its agent cannot tell or it
   * runs on no account; rejects with the reason in the user's words.
   */
  limits(session: SessionId): Promise<readonly AccountLimit[] | undefined>
  /**
   * List the conversations the agents have from outside OpenAtelier, the latest first.
   * @returns them; rejects with the reason in the user's words.
   */
  importable(): Promise<readonly ImportableSession[]>
  /**
   * Take one of them over.
   * @param found - one of {@link importable}.
   * @returns its Session; rejects with the reason in the user's words.
   */
  takeOver(found: ImportableSession): Promise<SessionId>
  /**
   * Look for the agents again, as after installing one.
   * @returns once the Host looked; the found agents arrive through `agents`.
   */
  refresh(): Promise<void>
}

/**
 * Make this part of the service.
 * @param parts - what it is made from.
 * @returns the part.
 */
export function agentsService(parts: WindowParts): AgentsService {
  const { scope, hostId, sessions, agents, known, agentOf, continuations, translate } = parts
  const limits = async (session: SessionId): Promise<readonly AccountLimit[] | undefined> => {
    const entry = sessions.entries.getSnapshot().get(session)
    const agent = agentOf(entry?.agentId)
    if (entry === undefined || agent?.capabilities.includes('limits') !== true) return undefined
    const { agentId, supplierId, cwd } = entry
    // A connection by key has no allowances of an account.
    if (supplierId !== undefined && !agent.suppliers.some(({ id, official }) => id === supplierId && official)) return undefined
    const query = { hostId, agentId, cwd, ...supplierId === undefined ? {} : { supplierId } }
    const result = await scope.remote.oaAgentCatalog.limits(query)
    if (!result.ok) throw explained(result.error, 'read', translate)
    return result.value
  }
  return {
    agents, known, limits,
    problemOf: agent => problemOf(agent, translate),
    importable: () => continuations.importable(), takeOver: found => continuations.takeOver(found),
    refresh: async () => {
      const result = await scope.remote.oaAgentCatalog.refresh({ hostId })
      if (result.ok) return
      // Why an agent stays away says more than that the request failed.
      const away = agents.getSnapshot().find(({ unreachable }) => unreachable !== undefined)
      if (away === undefined) throw explained(result.error, 'read', translate)
      throw /* plain-error: Shown to the user as it is. */ new Error(problemOf(away, translate), { cause: result.error })
    },
  }
}
