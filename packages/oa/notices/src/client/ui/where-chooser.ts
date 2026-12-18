/**
 * What the「去哪一张」chooser lists for a notice whose Session is open in several cards (S11 2.10): the cards grouped by
 * canvas, the canvas shown first and the others in the canvas list's order, each said in the center's words from the
 * canvas's description of the place. Pure, so the order and the words are tested apart from the drawing.
 * @module
 */
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { CanvasSummary } from '@openatelier/canvas/client/canvases-contract'
import type { CardSight, ContentPlace, PlaceDescription, PlaceState } from '@openatelier/canvas/client/contract'
import type { CanvasId } from '@openatelier/canvas/types'
import type { PlaceChoiceGroup, PlaceChoiceRow } from '@openatelier/shell/client/place-chooser'
import { iconNamed } from '@openatelier/ui-brand/client/icons'
import type { NoticeCenterLocaleKey } from './locales.ts'

type Copy = TranslateNS<'oaNoticeCenter'>

const SIDE_COPY: Readonly<Record<CardSight['side'], NoticeCenterLocaleKey>> = {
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

/** A card on another canvas says nothing of its state: its group already says the canvas is switched to first. */
const STATE_COPY: Readonly<Record<Exclude<PlaceState, 'otherCanvas'>, NoticeCenterLocaleKey>> = {
  seen: 'place.seen',
  offScreen: 'place.offScreen',
  summarized: 'place.summarized',
  maximized: 'place.maximized',
}

/** The chooser's groups, and the places in the order its choices are numbered. */
export interface WhereChoices {
  readonly groups: readonly PlaceChoiceGroup[]
  readonly places: readonly ContentPlace[]
}

/**
 * @param input - the places the notice is open in, how the canvas describes one, the canvases and the one shown.
 * @param t - the center's copy.
 * @returns the groups and the numbered places; a place the canvas no longer knows is left out.
 */
export function whereChoices(input: {
  readonly places: readonly ContentPlace[]
  readonly describe: (place: ContentPlace) => PlaceDescription | undefined
  readonly canvases: readonly CanvasSummary[]
  readonly shown: CanvasId
}, t: Copy): WhereChoices {
  const { places, describe, canvases, shown } = input
  const canvasOrder = [...canvases].sort((left, right) => Number(right.id === shown) - Number(left.id === shown))
  const groups: PlaceChoiceGroup[] = []
  const numbered: ContentPlace[] = []
  for (const canvas of canvasOrder) {
    const described = places
      .filter(place => place.canvasId === canvas.id)
      .flatMap((place) => {
        const description = describe(place)
        return description === undefined ? [] : [{ place, description }]
      })
    if (described.length === 0) continue
    const note = canvas.id === shown ? t('choose.current') : t('choose.switch')
    groups.push({ canvas: { name: canvas.name, color: canvas.color }, note, rows: described.map(entry => choiceRow(entry.description, t)) })
    numbered.push(...described.map(entry => entry.place))
  }
  return { groups, places: numbered }
}

function choiceRow(description: PlaceDescription, t: Copy): PlaceChoiceRow {
  const state = description.state === 'otherCanvas' ? '' : t(STATE_COPY[description.state])
  return { glyph: iconNamed(description.glyph), name: description.name.tab, where: whereOf(description, t), state }
}

/** 「左边」, with which tab it is in a card of several:「左边 · 第 2 个页签」; on another canvas only which tab. */
function whereOf(description: PlaceDescription, t: Copy): string {
  const { side, sideOfTabs } = description
  const hasTabs = sideOfTabs.count > 1
  if (side === undefined) return hasTabs ? t('place.tab', { n: sideOfTabs.index }) : ''
  const sideWords = t(SIDE_COPY[side])
  return hasTabs ? t('place.where', { side: sideWords, n: sideOfTabs.index }) : sideWords
}
