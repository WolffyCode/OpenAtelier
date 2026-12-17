/** What a mode switch's sketch shows (S14 图 08): everything it draws with room around, and the range on it. */
import { describe, expect, it } from 'vitest'
import { rangeInFrame, sketchFrameOf } from '../src/layout/sketch-frame.ts'

describe('a mode switch sketch', () => {
  it('shows everything it draws with room around, centred, at its own shape', () => {
    const frame = sketchFrameOf([{ x: 0, y: 0, w: 1000, h: 800 }, { x: 3000, y: 100, w: 480, h: 360 }], 1.6)
    // 3480 × 800 drawn, 6% of 3480 around: 3897.6 wide, so 2436 high around the middle.
    expect(frame.w).toBeCloseTo(3897.6)
    expect(frame.h).toBeCloseTo(2436)
    expect(frame.x + frame.w / 2).toBeCloseTo(1740)
    expect(frame.y + frame.h / 2).toBeCloseTo(400)
  })

  it('runs a range\'s open sides past the frame\'s edges', () => {
    const frame = { x: 0, y: 0, w: 1600, h: 1000 }
    const range = rangeInFrame({ left: 100, top: 46, bottom: 788 }, frame)
    expect(range).toMatchObject({ x: 100, y: 46, h: 742 })
    expect(range.x + range.w).toBeGreaterThan(frame.x + frame.w)
  })
})
