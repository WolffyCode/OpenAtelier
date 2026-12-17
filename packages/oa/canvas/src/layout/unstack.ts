/**
 * Where stacked cards go when the user takes them apart (S10 三): in stacking order from the bottom, a card that lies
 * over a card below it moves to the nearest free spot right, down, left or up of where it is, one gap from every card
 * below; a card over nothing stays, and so do the cards it lies under, which move themselves when their turn comes.
 * Cards keep their size. In a range (S14) a spot must lie inside it; with none, the card stays where it is.
 * @module
 */
import type { CanvasBounds } from '../extent.ts'
import { isInsideBounds, slideDownToClear, slideLeftToClear, slideRightToClear, slideUpToClear } from './placement.ts'
import { rectsOverlap, type WorldRect } from './world.ts'

/** A card as the taking apart reads it: its place and how high it lies. */
export interface StackedCard<Id extends string> {
  readonly id: Id
  readonly rect: WorldRect
  readonly z: number
}

/** Where a card that lay over another goes. */
export interface UnstackMove<Id extends string> {
  readonly id: Id
  readonly rect: WorldRect
}

/** How far a card moves to a spot. */
function shiftOf(from: WorldRect, to: WorldRect): number {
  return Math.abs(to.x - from.x) + Math.abs(to.y - from.y)
}

/**
 * The nearest free spot right, down, left or up of a card, keeping clear of the cards below it; on a tie in that
 * order, right first.
 * @param rect - where the card is.
 * @param below - the cards below it, where they end up.
 * @param bounds - the canvas range.
 * @returns the spot; undefined when no direction has one inside the range.
 */
function nearestClearSpot(rect: WorldRect, below: readonly WorldRect[], bounds: CanvasBounds): WorldRect | undefined {
  const inOrder = [slideRightToClear, slideDownToClear, slideLeftToClear, slideUpToClear]
  const spots = inOrder.map(slide => slide(rect, below)).filter(spot => isInsideBounds(spot, bounds))
  // toSorted keeps equal shifts in the order right, down, left, up.
  return spots.toSorted((first, second) => shiftOf(rect, first) - shiftOf(rect, second))[0]
}

/**
 * Take a canvas's stacked cards apart.
 * @param cards - the cards in the canvas's world (pinned cards are not among them).
 * @param bounds - the canvas range.
 * @returns the cards that move and where; none when nothing lies over another card.
 */
export function planUnstack<Id extends string>(cards: readonly StackedCard<Id>[], bounds: CanvasBounds): UnstackMove<Id>[] {
  const fromBottom = cards.toSorted((first, second) => first.z - second.z)
  const settled: WorldRect[] = []
  const moves: UnstackMove<Id>[] = []
  for (const card of fromBottom) {
    const isOverABelow = settled.some(below => rectsOverlap(card.rect, below))
    const spot = isOverABelow ? nearestClearSpot(card.rect, settled, bounds) : undefined
    if (spot === undefined) {
      settled.push(card.rect)
      continue
    }
    settled.push(spot)
    moves.push({ id: card.id, rect: spot })
  }
  return moves
}

/**
 * How many of a canvas's cards lie under another card: they overlap a card stacked higher. 「叠着 N」 shows it (S10 二).
 * @param cards - the cards in the canvas's world (pinned cards are not among them).
 * @returns the count; 0 when nothing is stacked.
 */
export function stackedCountOf<Id extends string>(cards: readonly StackedCard<Id>[]): number {
  return cards.filter(card => cards.some(other => other.z > card.z && rectsOverlap(card.rect, other.rect))).length
}
