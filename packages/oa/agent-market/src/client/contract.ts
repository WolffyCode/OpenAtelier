/**
 * What the agent market tells the rest of the interface: the skills, MCP servers and plugins that are on the Host.
 * @module @openatelier/agent-market/client/contract
 */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { Thing } from './things.ts'

export type { AddedThing, Thing } from './things.ts'

/** `ctx.agentMarket`, there while this window may read the settings. */
export interface AgentMarketFace {
  /** Everything on the Host, in the order it was added; undefined until the Host has told. */
  readonly added: HostObservable<readonly Thing[] | undefined>
  /** The picture a source gives a thing, as an address to show; undefined when there is none. */
  readonly pictureOf: (sourceId: string, id: string) => Promise<string | undefined>
  /**
   * Show something that is on the Host, in the market's page of the settings.
   * @param key - the thing's.
   */
  readonly show: (key: string) => void
}

/** The service name of {@link AgentMarketFace}. */
export const AGENT_MARKET_SERVICE = 'agentMarket'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** What is on the Host for agents, provided by `@openatelier/agent-market`. */
    agentMarket: AgentMarketFace
  }
}
