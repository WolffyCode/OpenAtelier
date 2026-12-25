/** The agents this Host is configured to offer. Which provider serves one is decided by registration alone. */
import type { AgentEntry, AgentId, CatalogQuery, Capability, SessionEntry } from '@openatelier/agent-contracts/public'
import type { AgentReport } from '@openatelier/agent-contracts/host'

/** One configured agent. The list order is the order users see. */
export interface AgentConfig {
  /** The id its provider registers. */
  id: string
  /** Name shown to the user. */
  label: string
  /** Icon name of the interface's icon set. */
  icon?: string
}

/**
 * What the user did with an agent of the deployment. Kept apart from the list, so one a later release brings is offered.
 * - `off`: new Sessions are not offered it, and the ones it has go on.
 * - `removed`: it is not there, and its Sessions can only be read.
 */
export type AgentStanding = 'off' | 'removed'

/** What the user did in the settings, as it is now. */
export interface UserChoices {
  readonly standings: () => Readonly<Record<string, AgentStanding>>
  /** Names of the connections that were removed, by agent and id. */
  readonly formerSuppliers: () => Readonly<Record<string, Readonly<Record<string, string>>>>
}

/** What a Session of a removed agent still does: it is read, put away, and gone on from with another agent. */
const readingActions: ReadonlySet<Capability> = new Set([
  'follow', 'cancel', 'rename', 'archive', 'unarchive', 'mark-read', 'reconcile', 'earlier', 'search', 'follow-task', 'stop-task', 'archive-task',
])

/** Joins the configured agents with what their providers report. */
export class Roster {
  /**
   * @param agents The agents of the deployment.
   * @param choices What the user did with them.
   */
  constructor(
    private readonly agents: readonly AgentConfig[],
    private readonly choices: UserChoices = { standings: () => ({}), formerSuppliers: () => ({}) },
  ) {}

  /** @returns Whether its Sessions can go on. */
  serves(id: AgentId): boolean {
    return this.knows(id) && this.choices.standings()[id] !== 'removed'
  }

  /** @returns Whether the deployment has it, removed by the user or not. */
  knows(id: AgentId): boolean {
    return this.agents.some(agent => agent.id === id)
  }

  /** @returns Whether a Session of the agent may do this. */
  allows(id: AgentId, action: Capability): boolean {
    return this.serves(id) || this.knows(id) && readingActions.has(action)
  }

  /** @returns Whether a new Session can start with it. */
  offers(id: AgentId): boolean {
    return this.serves(id) && this.choices.standings()[id] !== 'off'
  }

  /**
   * @param query Host and directory being described.
   * @param reports What registered providers say.
   * @param embedded Agents whose provider brings its own conversation interface.
   * @returns Every agent of the deployment, in order. One without a provider, or removed, is listed as not connected.
   */
  entries(query: CatalogQuery, reports: ReadonlyMap<string, AgentReport>, embedded: ReadonlySet<string>): AgentEntry[] {
    const former = this.choices.formerSuppliers()
    return this.agents.map(({ id, label, icon }, order) => {
      const isServed = this.serves(id as AgentId)
      const report = (isServed ? reports.get(id) : undefined) ?? { ...blankReport(query, id as AgentId), availability: 'not-connected' }
      return {
        ...report, label, order, ...icon === undefined ? {} : { icon }, ...embedded.has(id) ? { embedded: true } : {},
        ...former[id] === undefined ? {} : { formerSuppliers: former[id] },
        ...isServed ? {} : { removed: true }, ...isServed && !this.offers(id as AgentId) ? { unlisted: true } : {},
      }
    })
  }

  /** @returns Why a Session of the agent cannot be written to, given whether a provider serves it. */
  problem(id: AgentId, isServed: boolean): SessionEntry['problem'] {
    if (!this.serves(id)) return 'agent-removed'
    return isServed ? undefined : 'agent-not-connected'
  }
}

/** @returns A report that offers nothing, for an agent whose provider has said nothing yet. */
export function blankReport(query: CatalogQuery, id: AgentId): AgentReport {
  return {
    hostId: query.hostId, id, availability: 'loading', login: 'unknown', suppliers: [], modes: [], defaults: {},
    inputs: { prompt: {}, mcp: {}, plugins: [] }, capabilities: [],
  }
}
