import { describe, expect, it } from 'vitest'
import {
  cameraFitting, cameraRevealing, nextZoomStep, READABLE_ZOOM, visibleShareOf, wheelZoomedCamera, zoomAroundCenter,
} from '../src/layout/camera.ts'
import { isClearSpot, placeBeside, placeHeadAt, placeInView, placeNear, slideRightToClear } from '../src/layout/placement.ts'
import {
  boundsOf, CARD_GAP, clampZoom, HOME_CAMERA, pannedCamera, rectsOverlap, viewportOf, worldPointAt, ZOOM_MAX, ZOOM_MIN,
  zoomCameraAt,
} from '../src/layout/world.ts'

const AREA = { width: 1000, height: 800 }
const SIZE = { w: 200, h: 100 }

describe('world', () => {
  it('clamps zoom into 10%–200%', () => {
    expect(clampZoom(0.01)).toBe(ZOOM_MIN)
    expect(clampZoom(5)).toBe(ZOOM_MAX)
    expect(clampZoom(0.7)).toBe(0.7)
  })

  it('maps screen points to the world and back through the viewport', () => {
    const camera = { x: 100, y: 50, zoom: 2 }
    expect(viewportOf(camera, AREA)).toEqual({ x: 100, y: 50, w: 500, h: 400 })
    expect(worldPointAt(camera, { x: 20, y: 40 })).toEqual({ x: 110, y: 70 })
  })

  it('keeps the world point under the anchor while zooming', () => {
    const camera = { x: 30, y: -20, zoom: 0.8 }
    const anchor = { x: 321, y: 123 }
    const zoomed = zoomCameraAt(camera, anchor, 1.7)
    const before = worldPointAt(camera, anchor)
    const after = worldPointAt(zoomed, anchor)
    expect(zoomed.zoom).toBe(1.7)
    expect(after.x).toBeCloseTo(before.x, 9)
    expect(after.y).toBeCloseTo(before.y, 9)
    expect(zoomCameraAt(camera, anchor, 9).zoom).toBe(ZOOM_MAX)
  })

  it('pans against the pointer in world units', () => {
    expect(pannedCamera({ x: 0, y: 0, zoom: 2 }, { x: 40, y: -20 })).toEqual({ x: -20, y: 10, zoom: 2 })
  })

  it('treats touching edges as apart and bounds all rectangles', () => {
    const left = { x: 0, y: 0, w: 10, h: 10 }
    expect(rectsOverlap(left, { x: 10, y: 0, w: 5, h: 5 })).toBe(false)
    expect(rectsOverlap(left, { x: 0, y: 10, w: 5, h: 5 })).toBe(false)
    expect(rectsOverlap(left, { x: 9, y: 9, w: 5, h: 5 })).toBe(true)
    expect(boundsOf([])).toBeUndefined()
    expect(boundsOf([left, { x: -5, y: 20, w: 5, h: 5 }])).toEqual({ x: -5, y: 0, w: 15, h: 25 })
  })
})

describe('camera', () => {
  it('steps zoom by 10% and snaps between steps toward the direction', () => {
    expect(nextZoomStep(1, 1)).toBe(1.1)
    expect(nextZoomStep(1, -1)).toBe(0.9)
    expect(nextZoomStep(0.65, 1)).toBe(0.7)
    expect(nextZoomStep(0.65, -1)).toBe(0.6)
    expect(nextZoomStep((0.7 * 3) / 3 - 1e-9, 1)).toBe(0.8)
    expect(nextZoomStep(ZOOM_MAX, 1)).toBe(ZOOM_MAX)
    expect(nextZoomStep(ZOOM_MIN, -1)).toBe(ZOOM_MIN)
  })

  it('zooms one step per wheel notch and smoothly per pinch, around the pointer', () => {
    const anchor = { x: 500, y: 400 }
    const zoomOf = (deltaY: number, deltaMode: number) => wheelZoomedCamera(HOME_CAMERA, { deltaY, deltaMode }, anchor, 1).camera.zoom
    expect(zoomOf(-100, 0)).toBe(1.1)
    expect(zoomOf(40, 0)).toBe(0.9)
    expect(zoomOf(-3, 1)).toBe(1.1)
    const pinch = wheelZoomedCamera(HOME_CAMERA, { deltaY: -10, deltaMode: 0 }, anchor, 1)
    expect(pinch.camera.zoom).toBeCloseTo(Math.exp(0.1), 9)
    expect(pinch.handZoom).toBe(pinch.camera.zoom)
    expect(worldPointAt(pinch.camera, anchor).x).toBeCloseTo(500, 9)
  })

  it('rests a pinch at exactly 100% while the hand is within 3% of it, and lets go past that', () => {
    const anchor = { x: 500, y: 400 }
    const near = { x: 0, y: 0, zoom: 0.95 }
    const inside = wheelZoomedCamera(near, { deltaY: -3, deltaMode: 0 }, anchor, 0.95)
    expect(inside.camera.zoom).toBe(1)
    expect(inside.handZoom).toBeCloseTo(0.95 * Math.exp(0.03), 9)
    expect(worldPointAt(inside.camera, anchor)).toEqual(worldPointAt(near, anchor))
    const stillInside = wheelZoomedCamera(inside.camera, { deltaY: -4, deltaMode: 0 }, anchor, inside.handZoom)
    expect(stillInside.camera.zoom).toBe(1)
    const past = wheelZoomedCamera(stillInside.camera, { deltaY: -3, deltaMode: 0 }, anchor, stillInside.handZoom)
    expect(past.camera.zoom).toBeCloseTo(0.95 * Math.exp(0.1), 9)
    expect(past.camera.zoom).toBeGreaterThan(1.03)
    // A wheel notch still steps from what shows.
    expect(wheelZoomedCamera(inside.camera, { deltaY: -100, deltaMode: 0 }, anchor, inside.handZoom).camera.zoom).toBe(1.1)
  })

  it('zooms around the middle of the area', () => {
    const camera = zoomAroundCenter(HOME_CAMERA, AREA, 2)
    expect(worldPointAt(camera, { x: 500, y: 400 })).toEqual({ x: 500, y: 400 })
  })

  it('leaves a shown card alone, moves least to show one, and aligns the start of one wider than the view', () => {
    const shown = { x: 100, y: 100, w: 300, h: 200 }
    expect(cameraRevealing(HOME_CAMERA, shown, AREA)).toBe(HOME_CAMERA)
    expect(cameraRevealing(HOME_CAMERA, { x: 900, y: 100, w: 300, h: 200 }, AREA)).toEqual({ x: 228, y: 0, zoom: 1 })
    expect(cameraRevealing(HOME_CAMERA, { x: -300, y: 900, w: 200, h: 100 }, AREA)).toEqual({ x: -328, y: 228, zoom: 1 })
    expect(cameraRevealing(HOME_CAMERA, { x: 0, y: 100, w: 2000, h: 100 }, AREA)).toEqual({ x: -28, y: 0, zoom: 1 })
  })

  it('goes back to 100% below readable zoom, centering what fits and aligning what does not', () => {
    const far = { x: 0, y: 0, zoom: READABLE_ZOOM - 0.1 }
    expect(cameraRevealing(far, { x: 1000, y: 1000, w: 200, h: 100 }, AREA)).toEqual({ x: 600, y: 650, zoom: 1 })
    expect(cameraRevealing(far, { x: 0, y: 0, w: 2000, h: 2000 }, AREA)).toEqual({ x: -28, y: -28, zoom: 1 })
  })

  it('fits all rectangles at most at 100% and at least at 10%', () => {
    expect(cameraFitting([], AREA)).toBeUndefined()
    expect(cameraFitting([{ x: 0, y: 0, w: 100, h: 100 }], AREA)).toEqual({ x: -450, y: -350, zoom: 1 })
    const wide = cameraFitting([{ x: 0, y: 0, w: 1808, h: 10 }], AREA)
    expect(wide?.zoom).toBeCloseTo(0.5, 9)
    expect(cameraFitting([{ x: 0, y: 0, w: 1e6, h: 10 }], AREA)?.zoom).toBe(ZOOM_MIN)
    expect(cameraFitting([{ x: 0, y: 0, w: 1, h: 1 }], { width: 10, height: 10 })?.zoom).toBe(1)
  })

  it('measures the visible share of a card', () => {
    expect(visibleShareOf(HOME_CAMERA, { x: 900, y: 0, w: 200, h: 100 }, AREA)).toBeCloseTo(0.5, 9)
    expect(visibleShareOf(HOME_CAMERA, { x: 1000, y: 0, w: 200, h: 100 }, AREA)).toBe(0)
    expect(visibleShareOf(HOME_CAMERA, { x: 0, y: 800, w: 200, h: 100 }, AREA)).toBe(0)
    expect(visibleShareOf(HOME_CAMERA, { x: 0, y: 0, w: 200, h: 100 }, AREA)).toBe(1)
  })
})

describe('placement', () => {
  const card = { x: 0, y: 0, w: 200, h: 100 }

  it('needs one gap from every card for a free spot', () => {
    expect(isClearSpot({ x: 200 + CARD_GAP, y: 0, ...SIZE }, [card])).toBe(true)
    expect(isClearSpot({ x: 200 + CARD_GAP - 1, y: 0, ...SIZE }, [card])).toBe(false)
  })

  it('places beside the source, top aligned, and slides past a blocker', () => {
    expect(placeBeside(SIZE, card, [card])).toEqual({ x: 212, y: 0, ...SIZE })
    expect(placeBeside(SIZE, card, [])).toEqual({ x: 212, y: 0, ...SIZE })
    const blocker = { x: 212, y: 0, w: 100, h: 100 }
    expect(placeBeside(SIZE, card, [card, blocker])).toEqual({ x: 324, y: 0, ...SIZE })
    expect(slideRightToClear({ x: 0, y: 0, ...SIZE }, [card, blocker])).toEqual({ x: 324, y: 0, ...SIZE })
  })

  it('finds the first free spot in view, else right of the top row', () => {
    const viewport = { x: 0, y: 0, w: 1000, h: 800 }
    expect(placeInView(SIZE, viewport, [])).toEqual({ x: CARD_GAP, y: CARD_GAP, ...SIZE })
    const filler = { x: 12, y: 12, w: 200, h: 100 }
    expect(placeInView(SIZE, viewport, [filler])).toEqual({ x: 224, y: 12, ...SIZE })
    const wall = { x: 0, y: 0, w: 1000, h: 800 }
    expect(placeInView(SIZE, viewport, [wall])).toEqual({ x: 1012, y: 12, ...SIZE })
  })

  it('places at the clicked point, near it when taken, and over it when nothing is near', () => {
    expect(placeNear(SIZE, { x: 500, y: 500 }, [card])).toEqual({ x: 500, y: 500, ...SIZE })
    expect(placeNear(SIZE, { x: 10, y: 10 }, [card])).toEqual({ x: 10, y: 112, ...SIZE })
    const huge = { x: -1000, y: -1000, w: 3000, h: 3000 }
    expect(placeNear(SIZE, { x: 0, y: 0 }, [huge])).toEqual({ x: 0, y: 0, ...SIZE })
  })
  it('puts a card down by its header where the user points, over any card there (D1, S10 §4)', () => {
    expect(placeHeadAt({ w: 480, h: 360 }, { x: 1000, y: 300 })).toEqual({ x: 760, y: 282, w: 480, h: 360 })
  })

})
