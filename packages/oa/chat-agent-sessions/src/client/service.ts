/**
 * What the composer needs of the agent directory: the agents to choose from, the agent Sessions there are, and the
 * agent chosen for a conversation not started yet.
 * @module @openatelier/chat-agent-sessions/client/service
 */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { AgentEntry, AgentId, SessionEntry, SupplierId } from '@openatelier/agent-contracts/public'

/** What a new conversation is started with. */
export interface AgentChoice {
  readonly agentId: AgentId
  readonly supplierId?: SupplierId
  readonly modelId?: string
  readonly strengthId?: string
  readonly modeId?: string
}

/** Shows, in place of a draft, the Session made for it. */
export type ShowStarted = (draft: SessionId, session: SessionId) => Promise<void>

/** `ctx.agentSessions`. */
export interface AgentSessionsService {
  /** Every agent the Host offers, in its order. Empty until the directory answered, and without a directory. */
  readonly agents: HostObservable<readonly AgentEntry[]>
  /**
   * Say why an agent cannot start a conversation now.
   * @param agent - one of {@link agents}.
   * @returns the reason in the interface's language, or undefined when it can.
   */
  problemOf(agent: AgentEntry): string | undefined
  /**
   * Say why a connection of an agent cannot be used now.
   * @param supplier - one of the agent's connections.
   * @returns the reason in the interface's language, or undefined when nothing is wrong with it.
   */
  supplierProblemOf(supplier: AgentEntry['suppliers'][number]): string | undefined
  /** The Sessions of agents DSH does not open itself, by the id they have in `ctx.sessions`. */
  readonly sessions: HostObservable<ReadonlyMap<SessionId, SessionEntry>>
  /** The agent chosen for a blank conversation; one without an entry belongs to DSH. */
  readonly choices: HostObservable<ReadonlyMap<SessionId, AgentChoice>>
  /**
   * Choose the agent that starts a blank conversation. Its Session is made when the first message is sent.
   * @param draft - blank conversation being written in.
   * @param choice - the agent and its settings, or undefined to leave the conversation to DSH.
   */
  choose(draft: SessionId, choice: AgentChoice | undefined): void
  /**
   * Say how the interface shows the Session a draft became.
   * @param show - has every tab on the draft show the Session; resolves once they do.
   * @returns the disposer.
   */
  showStarted(show: ShowStarted): () => void
  /**
   * Put one of these Sessions away, or bring it back.
   * @param session - one of {@link sessions}.
   * @param archived - whether it is to be put away.
   * @returns once the Host stored it; rejects with the reason in the user's words.
   */
  setArchived(session: SessionId, archived: boolean): Promise<void>
  /**
   * Look for the agents again, as after installing one.
   * @returns once the Host looked; the found agents arrive through `agents`.
   */
  refresh(): Promise<void>
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** The agent directory as the conversation interface sees it, provided by `@openatelier/chat-agent-sessions`. */
    agentSessions: AgentSessionsService
  }
}
