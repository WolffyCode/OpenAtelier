/**
 * A slide always ends (卡死 12-18): jumped one gap past a card with fractional coordinates, the card came out one ulp short
 * of clear, and the same jump repeated forever.
 */
import { describe, expect, it } from 'vitest'
import { slideToClear, type SlideDirection } from '../src/layout/placement.ts'
import { CARD_GAP, rectsOverlap, type WorldRect } from '../src/layout/world.ts'

/** A slide reads the cards by filtering them; one that ends filters them a few times per card, a stuck one forever. */
const FILTERS_PER_CARD = 4

/** The cards, counting how often a slide filters them, so a slide that would not end fails instead of hanging the run. */
class CountedCards extends Array<WorldRect> {
  static filters = 0
  static limit = 0

  override filter(...args: Parameters<WorldRect[]['filter']>): WorldRect[] {
    CountedCards.filters += 1
    if (CountedCards.filters > CountedCards.limit) throw new Error('the slide did not end')
    return super.filter(...args)
  }
}

function counted(cards: readonly WorldRect[]): WorldRect[] {
  CountedCards.filters = 0
  CountedCards.limit = FILTERS_PER_CARD * (cards.length + 1)
  return CountedCards.from(cards)
}

/**
 * The same random numbers in [0, 1) every run, with all 53 bits filled: coordinates divided down in fixed-screen mode use
 * every bit, and only those round short of clear (32-bit fractions never do).
 */
function seeded(seed: number): () => number {
  const HIGH_BITS = 2 ** 26
  const ALL_BITS = 2 ** 53
  let state = seed
  const next32 = () => {
    state = (state + 0x6D2B79F5) | 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return (mixed ^ (mixed >>> 14)) >>> 0
  }
  return () => ((next32() >>> 5) * HIGH_BITS + (next32() >>> 6)) / ALL_BITS
}

/** Whether `spot` keeps one gap from `card`, to within the rounding of the numbers it was worked out from. */
function keepsTheGap(spot: WorldRect, card: WorldRect): boolean {
  const ROUNDING = 1e-6
  const apart = (from: number, to: number) => to - from >= CARD_GAP - ROUNDING
  const isApartAcross = apart(card.x + card.w, spot.x) || apart(spot.x + spot.w, card.x)
  const isApartUpDown = apart(card.y + card.h, spot.y) || apart(spot.y + spot.h, card.y)
  return isApartAcross || isApartUpDown
}

const DIRECTIONS: readonly SlideDirection[] = ['right', 'down']
const PAIRS = 200_000

describe('sliding a card to the first free spot', () => {
  it.each(DIRECTIONS)('ends %s past a card with fractional coordinates, one gap from it, for 200,000 random pairs', (direction) => {
    const random = seeded(DIRECTIONS.indexOf(direction) + 1)
    for (let pair = 0; pair < PAIRS; pair += 1) {
      const card = { x: random() * 3000 - 1500, y: random() * 3000 - 1500, w: 200 + random() * 400, h: 150 + random() * 400 }
      const start = {
        x: card.x + random() * card.w * 0.5,
        y: card.y + random() * card.h * 0.5,
        w: 200 + random() * 400,
        h: 150 + random() * 400,
      }
      const spot = slideToClear(start, counted([card]), direction)
      if (!keepsTheGap(spot, card)) throw new Error(`pair ${String(pair)} ${direction}: ${JSON.stringify({ card, start, spot })}`)
    }
  })

  it.each(DIRECTIONS)('ends %s past a row of touching cards with fractional sizes', (direction) => {
    const random = seeded(99)
    const row = Array.from({ length: 20 }, (_, index) => ({
      x: index * 333.3,
      y: index * 271.7,
      w: 321.31 + random(),
      h: 259.57 + random(),
    }))
    const spot = slideToClear({ x: 10.1, y: 10.1, w: 233.70285408598815, h: 300.3 }, counted(row), direction)
    expect(row.every(card => keepsTheGap(spot, card) || !rectsOverlap(spot, card))).toBe(true)
  })
})
