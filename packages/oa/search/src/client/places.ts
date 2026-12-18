/**
 * The「已经开着」chooser's words for a place an item is open in (S12 5.1). Which card, which tab, where it is and how it
 * is drawn come from the canvas (`describePlace`); this only writes them, and adds whether the tab is saved, which is
 * the tab's state rather than its place.
 * @module
 */
import type { Context } from '@deepseek-ai/cordis'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { CardSight, FocusTarget, PlaceDescription, PlaceState } from '@openatelier/canvas/client/contract'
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

const STATE_COPY: Readonly<Record<PlaceState, SearchLocaleKey>> = {
  seen: 'place.seen',
  offScreen: 'place.offScreen',
  summarized: 'place.summarized',
  maximized: 'place.maximized',
  otherCanvas: 'place.otherCanvas',
}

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
    return {
      glyph: iconNamed(place.glyph),
      name: place.name.card === undefined ? place.name.tab : t('place.inCard', { card: place.name.card, tab: place.name.tab }),
      where: whereOf(place, t),
      state: isUnsaved ? t('place.unsaved') : t(STATE_COPY[place.state]),
    }
  }
}

/** 「右上」, with which tab it is in a card of several:「右上 · 第 2 个页签」. */
function whereOf(place: PlaceDescription, t: TranslateNS<'oaSearch'>): string {
  const side = place.side === undefined ? '' : t(SIDE_COPY[place.side])
  if (place.sideOfTabs.count <= 1) return side
  return t('place.where', { side, n: place.sideOfTabs.index })
}
