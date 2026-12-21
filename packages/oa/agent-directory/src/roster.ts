/** The agents this Host is configured to offer. Which provider serves one is decided by registration alone. */
import type { AgentEntry, AgentId, CatalogQuery, SessionEntry } from '@openatelier/agent-contracts/public'
import type { AgentReport } from '@openatelier/agent-contracts/host'

/** One configured agent. The list order is the order users see. */
export interface AgentConfig {
  /** The id its provider registers. */
  id: string
  /** Name shown to the user. */
  label: string
  /** Icon name of the interface's icon set. */
  icon?: string
  /** Whether it is offered. Sessions of an agent turned off stay readable. */
  enabled: boolean
}

/** Joins the configured agents with what their providers report. */
export class Roster {
  private readonly offered: readonly AgentConfig[]

  constructor(agents: readonly AgentConfig[]) {
    this.offered = agents.filter(agent => agent.enabled)
  }

  offers(id: AgentId): boolean {
    return this.offered.some(agent => agent.id === id)
  }

  /**
   * @param query Host and directory being described.
   * @param reports What registered providers say.
   * @param embedded Agents whose provider brings its own conversation interface.
   * @returns Every offered agent in order. One without a provider is listed as not connected.
   */
  entries(query: CatalogQuery, reports: ReadonlyMap<string, AgentReport>, embedded: ReadonlySet<string>): AgentEntry[] {
    return this.offered.map(({ id, label, icon }, order) => {
      const report = reports.get(id) ?? { ...blankReport(query, id as AgentId), availability: 'not-connected' }
      return { ...report, label, order, ...icon === undefined ? {} : { icon }, ...embedded.has(id) ? { embedded: true } : {} }
    })
  }

  /** @returns Why a Session of the agent cannot be written to, given whether a provider serves it. */
  problem(id: AgentId, isServed: boolean): SessionEntry['problem'] {
    if (!this.offers(id)) return 'agent-disabled'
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
