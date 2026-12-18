/**
 * The「已经开着」chooser's row for a place an item is open in (S12 5.1). Which card, which tab, where it is and how it is
 * drawn come from the canvas, and so do the words for them (`describePlace`, `placeWords`); this adds the card's name
 * before the tab's and whether the tab is saved, which is the tab's state rather than its place.
 * @module
 */
import type { Context } from '@deepseek-ai/cordis'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { FocusTarget } from '@openatelier/canvas/client/contract'
import { iconNamed } from '@openatelier/ui-brand/client/icons'
import type { SearchPlace } from './search-model.ts'

/**
 * The chooser's rows line up with the places it asks about: one closed while it asks draws as an empty row until the
 * places it lists follow.
 */
const GONE_PLACE: SearchPlace = { glyph: iconNamed('general/layout'), name: '', where: '', state: '' }

/**
 * @param ctx - the plugin context with the canvas.
 * @param t - the panel's copy.
 * @returns how a place on the canvas shown is said.
 */
export function placeDescriber(ctx: Context, t: TranslateNS<'oaSearch'>): (target: FocusTarget) => SearchPlace {
  return (target) => {
    const place = ctx.canvas.describePlace({ canvasId: ctx.canvas.currentCanvas.getSnapshot(), ...target })
    if (place === undefined) return GONE_PLACE
    const isUnsaved = ctx.canvas.unfinishedOf(target.componentId)?.kind === 'unsaved'
    const words = ctx.canvas.placeWords(place)
    return {
      glyph: iconNamed(place.glyph),
      name: place.name.card === undefined ? place.name.tab : t('place.inCard', { card: place.name.card, tab: place.name.tab }),
      where: words.where,
      // Whether the tab is saved is the tab's state, which the panel adds; where it is the canvas says.
      state: isUnsaved ? t('place.unsaved') : words.state,
    }
  }
}
