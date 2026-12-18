/**
 * How the「已经开着」chooser says a place an item is open in (S12 5.1): the tab's glyph,「卡名 卡 · 页签名」in a card
 * of several tabs, where the card is from the view and which tab it is, and whether it is in sight, off screen or not
 * saved. Everything comes from the canvas service; the chooser only draws it.
 * @module
 */
import type { Context } from '@deepseek-ai/cordis'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { CardSight, FocusTarget } from '@openatelier/canvas/client/contract'
import { iconNamed } from '@openatelier/ui-brand/client/icons'
import type { SearchLocaleKey } from './locales.ts'
import type { SearchPlace } from './search-model.ts'

/** How the panel says where a card is from the view (S12 5.1 and 图 05: 「右上」). */
export const SIDE_COPY: Readonly<Record<CardSight['side'], SearchLocaleKey>> = {
  'center': 'place.side.center',
  'left': 'place.side.left',
  'right': 'place.side.right',
  'top': 'place.side.top',
  'bottom': 'place.side.bottom',
  'top-left': 'place.side.topLeft',
  'top-right': 'place.side.topRight',
  'bottom-left': 'place.side.bottomLeft',
  'bottom-right': 'place.side.bottomRight',
}

/**
 * @param ctx - the plugin context with the canvas.
 * @param t - the panel's copy.
 * @returns how a place is said.
 */
export function placeDescriber(ctx: Context, t: TranslateNS<'oaSearch'>): (target: FocusTarget) => SearchPlace {
  const titleOf = (componentId: FocusTarget['componentId'], fallback: string): string =>
    ctx.canvas.titleOf(componentId)?.getSnapshot() || fallback
  return (target) => {
    const components = ctx.canvas.components.getSnapshot()
    const component = components.find(summary => summary.id === target.componentId)
    const tabs = ctx.canvas.cards.getSnapshot().find(card => card.id === target.cardId)?.componentIds ?? []
    const tab = titleOf(target.componentId, component?.title ?? '')
    const namedBy = ctx.canvas.cardNameOf(target.cardId)?.namedBy
    const namer = components.find(summary => summary.id === namedBy)
    const isOneOfSeveral = tabs.length > 1 && namer !== undefined && namer.id !== target.componentId
    const sight = ctx.canvas.sightOf(target.cardId)
    const side = sight === undefined ? '' : t(SIDE_COPY[sight.side])
    const isUnsaved = ctx.canvas.unfinishedOf(target.componentId)?.kind === 'unsaved'
    let state = t('place.offScreen')
    if (isUnsaved) state = t('place.unsaved')
    else if (sight?.isOnScreen === true) state = t('place.seen')
    return {
      glyph: iconNamed(ctx.canvas.kindOf(component?.kind ?? '')?.glyph ?? 'general/layout'),
      name: isOneOfSeveral ? t('place.inCard', { card: titleOf(namer.id, namer.title), tab }) : tab,
      where: tabs.length > 1 ? t('place.where', { side, n: tabs.indexOf(target.componentId) + 1 }) : side,
      state,
    }
  }
}
