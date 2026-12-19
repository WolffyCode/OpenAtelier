/** The canvas range's arithmetic (S14 二、四、五): the range a mode takes, the range now, and the camera it allows. */
import { describe, expect, it } from 'vitest'
import { FREE_EXTENT, baseFor, cameraInExtent, extentOf } from '../src/extent.ts'
import { cardAreaOf } from '../src/layout/card-area.ts'

/** A card area the ranges below are laid on, 12 in from the sides of a 1440 × 900 canvas area and 46 down. */
const AREA = { x: 12, y: 46, w: 1416, h: 842 }

describe('the card area', () => {
  it('ends where the bars cut cards on each edge with a bar, and 12 in from an edge without one (S14 二, owner 2026-12-19)', () => {
    // Only the top row: cut at 38, 4 past its buttons.
    expect(cardAreaOf({ width: 1440, height: 900 }, { top: 38, right: 0, bottom: 0, left: 0 })).toEqual({ x: 12, y: 38, w: 1416, h: 850 })
    // Every bar: 40 in from each side, the bottom bar's top edge 36 up.
    const everyBar = { top: 38, right: 40, bottom: 36, left: 40 }
    expect(cardAreaOf({ width: 1440, height: 900 }, everyBar)).toEqual({ x: 40, y: 38, w: 1360, h: 826 })
  })
})

describe('the range a mode takes', () => {
  const camera = { x: 100, y: 200, zoom: 1 }
  const cards = [{ x: 50, y: 400, w: 480, h: 360 }, { x: 700, y: 150, w: 480, h: 360 }]

  it('is the card area in sight, reaching back to the leftmost card going right and to the topmost going down', () => {
    expect(baseFor('fixed', camera, AREA, cards)).toEqual({ left: 112, top: 246, right: 1528, bottom: 1088 })
    expect(baseFor('right', camera, AREA, cards)).toEqual({ left: 50, top: 246, bottom: 1088 })
    expect(baseFor('down', camera, AREA, cards)).toEqual({ left: 112, right: 1528, top: 150 })
    expect(baseFor('right', camera, AREA, [])).toEqual({ left: 112, top: 246, bottom: 1088 })
  })

  it('keeps its top-left corner and takes the card area\'s size now on the sides its mode bounds', () => {
    const base = { left: 50, top: 246, right: 1466, bottom: 1088 }
    expect(extentOf(undefined, AREA)).toBe(FREE_EXTENT)
    expect(extentOf({ mode: 'fixed', base }, { w: 1000, h: 600 })).toEqual({ mode: 'fixed', bounds: { left: 50, top: 246, right: 1050, bottom: 846 }, base })
    expect(extentOf({ mode: 'right', base }, { w: 1000, h: 600 })).toEqual({ mode: 'right', bounds: { left: 50, top: 246, bottom: 846 }, base })
    expect(extentOf({ mode: 'down', base }, { w: 1000, h: 600 })).toEqual({ mode: 'down', bounds: { left: 50, right: 1050, top: 246 }, base })
  })
})

describe('the camera a range allows', () => {
  const fixed = extentOf({ mode: 'fixed', base: { left: 112, top: 246, right: 1528, bottom: 1088 } }, AREA)
  const right = extentOf({ mode: 'right', base: { left: 50, top: 246, bottom: 1088 } }, AREA)
  const down = extentOf({ mode: 'down', base: { left: 112, right: 1528, top: 150 } }, AREA)

  it('lets the unlimited canvas have any camera', () => {
    const camera = { x: -30, y: 9, zoom: 0.4 }
    expect(cameraInExtent(camera, FREE_EXTENT, AREA)).toBe(camera)
  })

  it('holds a fixed canvas at 100% with the card area on the range', () => {
    expect(cameraInExtent({ x: 500, y: -80, zoom: 0.5 }, fixed, AREA)).toEqual({ x: 100, y: 200, zoom: 1 })
    const held = { x: 100, y: 200, zoom: 1 }
    expect(cameraInExtent(held, fixed, AREA)).toBe(held)
  })

  it('lets a growing canvas go on the way it grows but not back past the range\'s start, the other way held', () => {
    expect(cameraInExtent({ x: 900, y: 0, zoom: 1 }, right, AREA)).toEqual({ x: 900, y: 200, zoom: 1 })
    expect(cameraInExtent({ x: -300, y: 0, zoom: 1 }, right, AREA)).toEqual({ x: 38, y: 200, zoom: 1 })
    expect(cameraInExtent({ x: 0, y: 900, zoom: 1 }, down, AREA)).toEqual({ x: 100, y: 900, zoom: 1 })
    expect(cameraInExtent({ x: 0, y: -300, zoom: 1 }, down, AREA)).toEqual({ x: 100, y: 104, zoom: 1 })
  })
})
