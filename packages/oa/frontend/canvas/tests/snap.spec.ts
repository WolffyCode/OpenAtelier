import { describe, expect, it } from 'vitest'
import { snapMove, snapResize } from '../src/layout/snap.ts'

const neighbour = { x: 100, y: 100, w: 300, h: 200 }

describe('snapping a moved card (spec 4-06)', () => {
  it('lines up left edges within 8 screen pixels and draws the shared line', () => {
    const { rect, guides } = snapMove({ x: 105, y: 400, w: 200, h: 100 }, [neighbour], 1)
    expect(rect).toEqual({ x: 100, y: 400, w: 200, h: 100 })
    expect(guides).toEqual([{ kind: 'vertical', x: 100, y1: 100, y2: 500 }])
  })

  it('keeps the 12-pixel gap beside a card and marks it', () => {
    const { rect, guides } = snapMove({ x: 418, y: 100, w: 200, h: 100 }, [neighbour], 1)
    expect(rect.x).toBe(412)
    expect(rect.y).toBe(100)
    expect(guides).toContainEqual({ kind: 'gap-across', x: 400, y: 140 })
    expect(guides).toContainEqual({ kind: 'horizontal', y: 100, x1: 100, x2: 612 })
  })

  it('measures the threshold on screen: 8 pixels at 50% are 16 world pixels', () => {
    expect(snapMove({ x: 114, y: 600, w: 50, h: 50 }, [neighbour], 0.5).rect.x).toBe(100)
    expect(snapMove({ x: 114, y: 600, w: 50, h: 50 }, [neighbour], 1).rect.x).toBe(114)
  })

  it('leaves a card that comes near nothing where the drag put it', () => {
    expect(snapMove({ x: 700, y: 700, w: 50, h: 50 }, [neighbour], 1)).toEqual({ rect: { x: 700, y: 700, w: 50, h: 50 }, guides: [] })
  })
})

describe('snapping a resized card: only the sides it moves (spec 4-07, owner 2026-12-16)', () => {
  const least = { w: 260, h: 180 }

  it('brings a dragged top side level with another card\'s top and draws the line across both', () => {
    // The owner's case: the top side 2 pixels below the other card's top.
    const { rect, guides } = snapResize({ x: 600, y: 102, w: 300, h: 400 }, { across: undefined, down: 'near' }, least, [neighbour], 1)
    expect(rect).toEqual({ x: 600, y: 100, w: 300, h: 402 })
    expect(guides).toEqual([{ kind: 'horizontal', y: 100, x1: 100, x2: 900 }])
  })

  it('leaves the sides it does not move: a right side never snaps the left one', () => {
    const { rect } = snapResize({ x: 105, y: 400, w: 300, h: 200 }, { across: 'far', down: undefined }, least, [neighbour], 1)
    expect(rect.x).toBe(105)
  })

  it('stops a dragged right side the 12-pixel gap before another card, and marks the gap', () => {
    const { rect, guides } = snapResize({ x: 0, y: 400, w: 85, h: 200 }, { across: 'far', down: undefined }, { w: 50, h: 50 }, [neighbour], 1)
    expect(rect).toEqual({ x: 0, y: 400, w: 88, h: 200 })
    expect(guides).toEqual([{ kind: 'gap-across', x: 88, y: 400 + 40 }])
  })

  it('never snaps a card smaller than it may be', () => {
    // The bottom side 4 pixels past the gap above the neighbour would have to shrink the card under its least height.
    const { rect, guides } = snapResize({ x: 600, y: -86, w: 300, h: 178 }, { across: undefined, down: 'far' }, { w: 260, h: 178 }, [neighbour], 1)
    expect(rect.h).toBe(178)
    expect(guides).toEqual([])
  })
})
