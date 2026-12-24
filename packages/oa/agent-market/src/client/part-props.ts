/** What every part of the page is given. @module */
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { AgentMarketModel, AgentMarketView } from './market-model.ts'

/** The view, the model that takes what the user does, and the copy. */
export interface PartProps {
  readonly view: AgentMarketView
  readonly model: AgentMarketModel
  readonly t: TranslateNS<'oaAgentMarket'>
  /** The interface language, for dates. */
  readonly language: string
}
