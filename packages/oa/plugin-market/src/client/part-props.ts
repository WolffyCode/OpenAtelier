/** What every part of the plugin pages is given. @module */
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { MarketModel, MarketView } from './market-model.ts'

/** The view, the model that takes what the user does, and the copy. */
export interface PartProps {
  readonly view: MarketView
  readonly model: MarketModel
  readonly t: TranslateNS<'oaPluginMarket'>
  /** The interface language, for numbers and dates. */
  readonly language: string
  /** This window is the desktop application's. */
  readonly isDesktop: boolean
}
