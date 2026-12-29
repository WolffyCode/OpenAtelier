/** Cards on a range that follows the window, drawn to scale (S14 五, 图 13). */
import { describe, expect, it } from 'vitest'
import { fitScaleOf, SAME_SCALE, shownRectOf, storedFieldsOf } from '../src/layout/fit-scale.ts'

const LEAST = { w: 260, h: 180 }
const BASE = { left: 0, top: 46, right: 1400, bottom: 846 }
const CARD = { x: 700, y: 446, w: 560, h: 400 }

describe('drawing stored cards to the current range', () => {
  it('draws them as stored without a base, on the same range, and on axes the range does not bound', () => {
    expect(fitScaleOf(undefined, BASE)).toEqual(SAME_SCALE)
    expect(shownRectOf(CARD, fitScaleOf(BASE, BASE), LEAST)).toEqual(CARD)
    const grownRight = fitScaleOf({ top: 46, bottom: 846 }, { top: 46, bottom: 846 })
    expect(shownRectOf(CARD, grownRight, LEAST)).toEqual(CARD)
  })

  it('scales place and size with a one-screen range that shrank, both axes (固定一屏)', () => {
    const half = fitScaleOf(BASE, { left: 0, top: 46, right: 700, bottom: 446 })
    expect(shownRectOf(CARD, half, LEAST)).toEqual({ x: 350, y: 246, w: 280, h: 200 })
  })

  it('stops shrinking a card at the least size and never draws it bigger than stored (窗口拖大)', () => {
    const quarter = fitScaleOf(BASE, { left: 0, top: 46, right: 350, bottom: 246 })
    expect(shownRectOf(CARD, quarter, LEAST)).toMatchObject({ w: 260, h: 180 })
    const wider = fitScaleOf(BASE, { left: 0, top: 46, right: 2800, bottom: 1646 })
    expect(shownRectOf(CARD, wider, LEAST)).toEqual(CARD)
  })

  it('scales only the bounded axis of a range that grows (向右扩展的高、向下扩展的宽)', () => {
    const lower = fitScaleOf({ top: 46, bottom: 846 }, { top: 46, bottom: 446 })
    expect(shownRectOf(CARD, lower, LEAST)).toEqual({ x: 700, y: 246, w: 560, h: 200 })
  })

  it('stores a drawn place back where the stored one was, so dragging the window back and forth does not drift', () => {
    const half = fitScaleOf(BASE, { left: 0, top: 46, right: 700, bottom: 446 })
    const shown = shownRectOf(CARD, half, LEAST)
    expect(storedFieldsOf({ x: shown.x, y: shown.y }, half)).toEqual({ x: CARD.x, y: CARD.y })
    expect(storedFieldsOf({ w: shown.w }, half)).toEqual({ w: CARD.w })
  })
})
