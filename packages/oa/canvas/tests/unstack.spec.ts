/** Taking stacked cards apart (S10 三) and counting them (S10 二), on the cards of the design (叠放.html). */
import { describe, expect, it } from 'vitest'
import { planUnstack, stackedCountOf, type StackedCard } from '../src/layout/unstack.ts'
import type { WorldRect } from '../src/layout/world.ts'

type Key = 'D' | 'P' | 'Q' | 'T' | 'X'

/** The design's canvas, from the bottom: D apart, P under Q, T under X. */
const DESIGN: readonly StackedCard<Key>[] = [
  { id: 'D', rect: { x: 1040, y: 80, w: 360, h: 280 }, z: 1 },
  { id: 'P', rect: { x: 60, y: 600, w: 360, h: 240 }, z: 2 },
  { id: 'Q', rect: { x: 240, y: 660, w: 360, h: 220 }, z: 3 },
  { id: 'T', rect: { x: 300, y: 180, w: 520, h: 380 }, z: 4 },
  { id: 'X', rect: { x: 600, y: 382, w: 460, h: 320 }, z: 5 },
]

function card(id: string, rect: WorldRect, z: number): StackedCard<string> {
  return { id, rect, z }
}

describe('taking stacked cards apart', () => {
  it('moves only the cards lying over one below, to the nearest free spot, as the design draws it', () => {
    expect(planUnstack(DESIGN, {})).toEqual([
      { id: 'Q', rect: { x: 432, y: 660, w: 360, h: 220 } },
      { id: 'X', rect: { x: 832, y: 382, w: 460, h: 320 } },
    ])
  })

  it('takes the nearest of right, down, left and up, and right on a tie', () => {
    const below = card('below', { x: 0, y: 0, w: 400, h: 400 }, 1)
    const nearLeft = card('over', { x: -280, y: 0, w: 300, h: 200 }, 2)
    expect(planUnstack([below, nearLeft], {})).toEqual([{ id: 'over', rect: { x: -312, y: 0, w: 300, h: 200 } }])
    // In the middle: every direction is 362 away.
    const centred = card('over', { x: 50, y: 50, w: 300, h: 300 }, 2)
    expect(planUnstack([below, centred], {})).toEqual([{ id: 'over', rect: { x: 412, y: 50, w: 300, h: 300 } }])
  })

  it('looks only inside the range, and leaves a card with no room in it where it is', () => {
    const below = card('below', { x: 0, y: 0, w: 400, h: 300 }, 1)
    const over = card('over', { x: 100, y: 100, w: 300, h: 200 }, 2)
    expect(planUnstack([below, over], { left: 0, top: 0, right: 700, bottom: 520 }))
      .toEqual([{ id: 'over', rect: { x: 100, y: 312, w: 300, h: 200 } }])
    expect(planUnstack([below, over], { left: 0, top: 0, right: 500, bottom: 400 })).toEqual([])
  })

  it('moves nothing when no card lies over another', () => {
    expect(planUnstack([DESIGN[0], DESIGN[1], DESIGN[3]].filter(entry => entry !== undefined), {})).toEqual([])
  })
})

describe('counting stacked cards', () => {
  it('counts the cards a card stacked higher lies over', () => {
    expect(stackedCountOf(DESIGN)).toBe(2)
    expect(stackedCountOf([])).toBe(0)
  })
})
