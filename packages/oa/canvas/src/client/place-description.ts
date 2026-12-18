/**
 * How a place an open tab is in is said (S11 2.10「去哪一张」, S12 5.1「已经开着」): the tab's glyph, its name and the
 * card's when the card is named by another tab, which tab it is, where the card is from the view and how it is drawn.
 * The rule is the canvas's alone; the choosers only write it in their own words.
 * @module
 */
import type { IconName } from '@openatelier/ui-brand/client/icons'
import type { CardSight, PlaceDescription, PlaceState } from '../contract.ts'
import type { ComponentId } from '../types.ts'
import { namingTab, type NamedTab } from './card-name.ts'

/** How the card is drawn in this window, when its canvas is the one shown. */
export interface ShownCardFacts {
  readonly sight: CardSight
  /** It fills the canvas. */
  readonly isMaximized: boolean
  /** Some of it is in the viewport and not covered by a maximized card (`CanvasView.visible`). */
  readonly isVisible: boolean
  /** The camera's zoom draws it as a summary face or a block of color (it is neither pinned nor maximized). */
  readonly isSummarized: boolean
}

/** What the canvas knows of a place now. */
export interface PlaceFacts {
  readonly tab: ComponentId
  /** The card's tabs in order, the place's own among them. */
  readonly tabs: readonly NamedTab[]
  /** The name the user gave the card, if any. */
  readonly givenCardName: string | undefined
  readonly glyph: IconName
  /** How the card is drawn; undefined while its canvas is not the one shown. */
  readonly shown: ShownCardFacts | undefined
}

/**
 * @param facts - the place's tab, card and how it is drawn.
 * @returns the place as structure; undefined when the tab is not one of the card's.
 */
export function describePlace(facts: PlaceFacts): PlaceDescription | undefined {
  const at = facts.tabs.findIndex(tab => tab.id === facts.tab)
  const tab = facts.tabs[at]
  if (tab === undefined) return undefined
  const namer = namingTab(facts.tabs, facts.givenCardName)
  const isNamedByAnother = facts.tabs.length > 1 && namer !== undefined && namer.id !== tab.id
  const name = isNamedByAnother ? { tab: tab.title, card: namer.title } : { tab: tab.title }
  return {
    glyph: facts.glyph,
    name,
    side: facts.shown?.sight.side,
    sideOfTabs: { index: at + 1, count: facts.tabs.length },
    state: placeStateOf(facts.shown),
  }
}

/** Maximized first: it is the one card in sight; a card out of the viewport is off screen however the zoom draws it. */
function placeStateOf(shown: ShownCardFacts | undefined): PlaceState {
  if (shown === undefined) return 'otherCanvas'
  if (shown.isMaximized) return 'maximized'
  if (!shown.isVisible) return 'offScreen'
  return shown.isSummarized ? 'summarized' : 'seen'
}
