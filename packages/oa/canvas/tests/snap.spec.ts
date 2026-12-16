import { describe, expect, it } from 'vitest'
import { snapMove } from '../src/layout/snap.ts'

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
