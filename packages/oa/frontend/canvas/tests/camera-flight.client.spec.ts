/** Camera flights (C9, S3): the end of bringing a card to the user, the near and far ways there, and their timing. */
import { describe, expect, it } from 'vitest'
import {
  CAMERA_FAR_MS, CAMERA_NEAR_MS, cameraCentering, cubicBezier, isWithinSnap, MIN_ZOOM_IN_FLIGHT, planFlight,
} from '../src/layout/camera-flight.ts'
import type { Camera, Point } from '../src/layout/world.ts'

const area = { width: 1440, height: 900 }
const screenOf = (camera: Camera, point: Point) => ({ x: (point.x - camera.x) * camera.zoom, y: (point.y - camera.y) * camera.zoom })

describe('where bringing a card to the user ends', () => {
  it('puts the card in the middle at the same zoom, back to 100% first below readable', () => {
    const card = { x: 2000, y: 1000, w: 400, h: 300 }
    const middle = { x: 2200, y: 1150 }
    const at80 = cameraCentering({ x: 0, y: 0, zoom: 0.8 }, card, area)
    expect(at80.zoom).toBe(0.8)
    expect(screenOf(at80, middle)).toEqual({ x: 720, y: 450 })
    expect(cameraCentering({ x: 0, y: 0, zoom: 0.4 }, card, area).zoom).toBe(1)
  })

  it('shows a card larger than the area from its top and left edges', () => {
    const tall = cameraCentering({ x: 0, y: 0, zoom: 1 }, { x: 100, y: 200, w: 2000, h: 3000 }, area)
    expect(tall).toEqual({ x: 100, y: 200, zoom: 1 })
  })

  it('does not move for less than 24 screen pixels at the same zoom', () => {
    expect(isWithinSnap({ x: 0, y: 0, zoom: 2 }, { x: 10, y: 5, zoom: 2 })).toBe(true)
    expect(isWithinSnap({ x: 0, y: 0, zoom: 2 }, { x: 12, y: 0, zoom: 2 })).toBe(false)
    expect(isWithinSnap({ x: 0, y: 0, zoom: 1 }, { x: 0, y: 0, zoom: 1.1 })).toBe(false)
  })
})

describe('the near flight', () => {
  const from = { x: 0, y: 0, zoom: 1 }
  const anchor = { x: 900, y: 500 }
  const to = { x: 400, y: 100, zoom: 0.5 }

  it('keeps the aimed-at point on a straight screen line and zooms on a log scale', () => {
    const flight = planFlight({ from, to, anchor, area, toCard: true })
    expect(flight.kind).toBe('near')
    expect(flight.at(0)).toEqual(from)
    const end = flight.at(1)
    expect(end).toEqual(to)
    const start = screenOf(from, anchor)
    const finish = screenOf(to, anchor)
    for (const progress of [0.2, 0.5, 0.8]) {
      const point = screenOf(flight.at(progress), anchor)
      const cross = (point.x - start.x) * (finish.y - start.y) - (point.y - start.y) * (finish.x - start.x)
      expect(Math.abs(cross)).toBeLessThan(1e-6)
      const zoom = flight.at(progress).zoom
      expect(Math.log(zoom)).toBeGreaterThanOrEqual(Math.log(0.5) - 1e-9)
      expect(Math.log(zoom)).toBeLessThanOrEqual(0)
    }
  })

  it('lasts 240 + 0.12 per pixel + 160 per octave, within 240 to 480, focuses at 60% and changes tier at the smallest moment', () => {
    const flight = planFlight({ from, to, anchor, area, toCard: true })
    const start = screenOf(from, anchor)
    const finish = screenOf(to, anchor)
    expect(flight.durationMs).toBeCloseTo(Math.min(480, 240 + 0.12 * Math.hypot(finish.x - start.x, finish.y - start.y) + 160), 6)
    expect(flight.focusAt).toBe(0.6)
    expect(flight.dimsOthers).toBe(false)
    expect(flight.tierAt).toBe(1)
    expect(planFlight({ from: to, to: from, anchor, area, toCard: true }).tierAt).toBe(0)
    expect(planFlight({ from, to: { x: 5000, y: 0, zoom: 0.25 }, anchor, area, toCard: true }).durationMs).toBe(CAMERA_NEAR_MS[1])
  })
})

describe('the far flight', () => {
  const from = { x: 0, y: 0, zoom: 1 }
  const card = { x: 6000, y: 3000, w: 400, h: 300 }
  const anchor = { x: 6200, y: 3150 }

  it('is taken only towards a card over 1.2 window widths away while readable', () => {
    const to = cameraCentering(from, card, area)
    expect(planFlight({ from, to, anchor, area, toCard: true }).kind).toBe('far')
    expect(planFlight({ from, to, anchor, area, toCard: false }).kind).toBe('near')
    expect(planFlight({ from: { ...from, zoom: 0.4 }, to, anchor, area, toCard: true }).kind).toBe('near')
    const close = { x: 1500, y: 600 }
    const closeTo = cameraCentering(from, { x: 1300, y: 450, w: 400, h: 300 }, area)
    expect(planFlight({ from, to: closeTo, anchor: close, area, toCard: true }).kind).toBe('near')
  })

  it('zooms out to no less than 50% and back in, lands where it aims, dims the others and focuses at 75%', () => {
    const to = cameraCentering(from, card, area)
    const flight = planFlight({ from, to, anchor, area, toCard: true })
    const zooms = Array.from({ length: 21 }, (_, step) => flight.at(step / 20).zoom)
    expect(Math.min(...zooms)).toBeGreaterThanOrEqual(MIN_ZOOM_IN_FLIGHT)
    expect(Math.min(...zooms)).toBeLessThan(1)
    expect(flight.at(1)).toEqual(to)
    expect(flight.at(0).x).toBeCloseTo(from.x, 6)
    expect(flight.durationMs).toBeGreaterThanOrEqual(CAMERA_FAR_MS[0])
    expect(flight.durationMs).toBeLessThanOrEqual(CAMERA_FAR_MS[1])
    expect(flight).toMatchObject({ kind: 'far', focusAt: 0.75, dimsOthers: true })
  })
})

it('eases like CSS cubic-bezier', () => {
  const linear = cubicBezier([0, 0, 1, 1])
  expect(linear(0.3)).toBeCloseTo(0.3, 6)
  const ease = cubicBezier([0.25, 0.1, 0.1, 1])
  expect(ease(0)).toBeCloseTo(0, 6)
  expect(ease(1)).toBeCloseTo(1, 6)
  expect(ease(0.5)).toBeGreaterThan(0.5)
})
