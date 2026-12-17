/** The camera's flights (C9, S3): played frame by frame, held tiers, interruptions, the focus moment and reduced motion. */
import { describe, expect, it } from 'vitest'
import { CameraController, cardFlightRole, type CameraMotion } from '../src/client/camera-controller.ts'
import { ValueSource } from '../src/client/observable.ts'
import { NO_INSETS, type AreaInsets, type Camera, type WorldRect } from '../src/layout/world.ts'
import type { CardId } from '../src/types.ts'

/** A clock the test moves by hand: frames run only when the test says how much time passed. */
function manualMotion(isReduced = false) {
  let time = 0
  let pending: ((now: number) => void) | undefined
  const motion: CameraMotion = {
    frame: (run) => {
      pending = run
      return () => { if (pending === run) pending = undefined }
    },
    now: () => time,
    isReduced: () => isReduced,
  }
  const advance = (ms: number) => {
    time += ms
    const run = pending
    pending = undefined
    run?.(time)
  }
  return { motion, advance, isWaiting: () => pending !== undefined }
}

function controllerWith(motion: CameraMotion, cards: readonly WorldRect[] = [], insets: AreaInsets = NO_INSETS) {
  const camera = new ValueSource<Camera>({ x: 0, y: 0, zoom: 1 })
  const controller = new CameraController({
    camera, area: new ValueSource({ width: 1440, height: 900 }), insets: () => insets, isLocked: () => false,
    worldCards: () => cards, motion,
  })
  return { camera, controller }
}

const card = (id: string, rect: WorldRect, isPinned = false) => ({ cardId: id as CardId, rect, isPinned })
const aimed = { userInitiated: true, center: true }

describe('camera flights', () => {
  it('keeps what it frames and shows outside the bars: the middle and the margins are those of the part left free', () => {
    const clock = manualMotion(true)
    const bars = { top: 40, right: 44, bottom: 36, left: 0 }
    const { camera, controller } = controllerWith(clock.motion, [{ x: 0, y: 0, w: 1396, h: 824 }], bars)
    expect(controller.usableViewport()).toEqual({ x: 0, y: 40, w: 1396, h: 824 })
    controller.reveal(card('near', { x: 900, y: 500, w: 400, h: 300 }), aimed)
    clock.advance(1000)
    // Centered in the 1396 × 824 left free under the top row and beside the right bar.
    expect(camera.getSnapshot()).toEqual({ x: 1100 - 698, y: 650 - 412 - 40, zoom: 1 })
    expect(controller.usableViewport()).toEqual({ x: 402, y: 238, w: 1396, h: 824 })
    controller.fitAll()
    clock.advance(1000)
    const fitted = camera.getSnapshot()
    const sight = controller.usableViewport()
    // The card fills the free part but for the 48 margin on each side; none of it lies under a bar.
    expect(fitted.zoom).toBeCloseTo((824 - 96) / 824)
    expect(sight.y).toBeLessThanOrEqual(0)
    expect(sight.y + sight.h).toBeGreaterThanOrEqual(824)
    expect(sight.x + sight.w).toBeGreaterThanOrEqual(1396)
  })

  it('flies an aimed-at card to the middle frame by frame and lets go at the end', () => {
    const clock = manualMotion()
    const { camera, controller } = controllerWith(clock.motion)
    controller.reveal(card('near', { x: 900, y: 500, w: 400, h: 300 }), aimed)
    expect(controller.flight.getSnapshot()).toMatchObject({ targetCardId: 'near', dimsOthers: false, isFocusShown: false })
    clock.advance(60)
    const halfway = camera.getSnapshot()
    expect(halfway.x).toBeGreaterThan(0)
    clock.advance(1000)
    expect(camera.getSnapshot()).toEqual({ x: 1100 - 720, y: 650 - 450, zoom: 1 })
    expect(controller.flight.getSnapshot()).toBeUndefined()
    expect(clock.isWaiting()).toBe(false)
  })

  it('shows the focus frame from 60% of a near flight and dims the others on a far one until 75%', () => {
    const clock = manualMotion()
    const { controller } = controllerWith(clock.motion)
    controller.reveal(card('near', { x: 900, y: 500, w: 400, h: 300 }), aimed)
    clock.advance(10)
    expect(controller.flight.getSnapshot()?.isFocusShown).toBe(false)
    clock.advance(240)
    expect(controller.flight.getSnapshot()?.isFocusShown ?? true).toBe(true)
    controller.cancelFlight()
    controller.reveal(card('far', { x: 9000, y: 6000, w: 400, h: 300 }), aimed)
    expect(controller.flight.getSnapshot()).toMatchObject({ targetCardId: 'far', dimsOthers: true, isFocusShown: false })
    clock.advance(300)
    expect(controller.flight.getSnapshot()?.dimsOthers).toBe(true)
  })

  it('stops where it is on a pan or a wheel zoom, and an aim from there starts over', () => {
    const clock = manualMotion()
    const { camera, controller } = controllerWith(clock.motion)
    controller.reveal(card('near', { x: 900, y: 500, w: 400, h: 300 }), aimed)
    clock.advance(80)
    const stopped = camera.getSnapshot()
    controller.panBy({ x: 0, y: 0 })
    expect(controller.flight.getSnapshot()).toBeUndefined()
    expect(camera.getSnapshot()).toEqual(stopped)
    clock.advance(1000)
    expect(camera.getSnapshot()).toEqual(stopped)
    controller.reveal(card('near', { x: 900, y: 500, w: 400, h: 300 }), aimed)
    controller.wheelZoom({ deltaY: 0, deltaMode: 0 }, { x: 0, y: 0 })
    expect(controller.flight.getSnapshot()).toBeUndefined()
  })

  it('holds the tier during a flight: zooming out changes it only at the end, zooming in at once', () => {
    const clock = manualMotion()
    const { camera, controller } = controllerWith(clock.motion, [{ x: 0, y: 0, w: 400, h: 300 }, { x: 20000, y: 12000, w: 400, h: 300 }])
    const release = controller.followZoomTier()
    controller.fitAll()
    clock.advance(300)
    expect(camera.getSnapshot().zoom).toBeLessThan(0.45)
    expect(controller.tier.getSnapshot()).toBe('normal')
    clock.advance(1000)
    expect(controller.tier.getSnapshot()).toBe('block')
    controller.actualSize()
    expect(controller.tier.getSnapshot()).toBe('normal')
    clock.advance(1000)
    release()
  })

  it('does not move for a pinned card, one already within 24 pixels of the middle, or a move the user did not ask for', () => {
    const clock = manualMotion()
    const { camera, controller } = controllerWith(clock.motion)
    controller.reveal(card('pinned', { x: 9000, y: 6000, w: 400, h: 300 }, true), aimed)
    controller.reveal(card('middle', { x: 510, y: 300, w: 400, h: 300 }), aimed)
    controller.reveal(card('far', { x: 9000, y: 6000, w: 400, h: 300 }), { userInitiated: false, center: true })
    expect(controller.flight.getSnapshot()).toBeUndefined()
    expect(camera.getSnapshot()).toEqual({ x: 0, y: 0, zoom: 1 })
  })

  it('shows a card just opened with the least move, without the far path', () => {
    const clock = manualMotion()
    const { camera, controller } = controllerWith(clock.motion)
    controller.reveal(card('seen', { x: 100, y: 100, w: 400, h: 300 }), { userInitiated: true, center: false })
    expect(controller.flight.getSnapshot()).toBeUndefined()
    controller.reveal(card('off', { x: 9000, y: 100, w: 400, h: 300 }), { userInitiated: true, center: false })
    expect(controller.flight.getSnapshot()?.targetCardId).toBeUndefined()
    expect(controller.flight.getSnapshot()?.dimsOthers).toBe(false)
    clock.advance(1000)
    expect(camera.getSnapshot().x).toBe(9000 + 400 + 28 - 1440)
  })

  it('flies key and menu zooms around the middle', () => {
    const clock = manualMotion()
    const { camera, controller } = controllerWith(clock.motion)
    controller.zoomStep(1)
    expect(controller.flight.getSnapshot()).toBeDefined()
    clock.advance(1000)
    expect(camera.getSnapshot().zoom).toBeCloseTo(1.1, 9)
    expect((720 / 1.1 + camera.getSnapshot().x)).toBeCloseTo(720, 6)
  })

  it('adds up zoom steps that come while the last one flies, and steps from the shown zoom at rest', () => {
    const clock = manualMotion()
    const { camera, controller } = controllerWith(clock.motion)
    camera.set({ x: 0, y: 0, zoom: 0.4 })
    controller.zoomStep(-1)
    clock.advance(50)
    // The key that brings the next step stops this flight first, as the stage does on every key.
    controller.cancelFlight()
    controller.zoomStep(-1)
    clock.advance(1000)
    expect(camera.getSnapshot().zoom).toBeCloseTo(0.2, 9)
    camera.set({ x: 0, y: 0, zoom: 1.004 })
    controller.zoomStep(-1)
    clock.advance(1000)
    expect(camera.getSnapshot().zoom).toBeCloseTo(0.9, 9)
  })

  it('jumps with reduced motion and counts the jump for the fade', () => {
    const clock = manualMotion(true)
    const { camera, controller } = controllerWith(clock.motion)
    controller.reveal(card('near', { x: 900, y: 500, w: 400, h: 300 }), aimed)
    expect(controller.flight.getSnapshot()).toBeUndefined()
    expect(camera.getSnapshot()).toEqual({ x: 380, y: 200, zoom: 1 })
    expect(controller.jumps.getSnapshot()).toBe(1)
  })
})

it('gives each card its part in a flight: the target arriving then focused, the others flying or dimmed', () => {
  const target = 'a' as CardId
  const other = 'b' as CardId
  expect(cardFlightRole(undefined, target)).toBeUndefined()
  expect(cardFlightRole({ targetCardId: target, dimsOthers: true, isFocusShown: false, path: [] }, target)).toBe('arriving')
  expect(cardFlightRole({ targetCardId: target, dimsOthers: true, isFocusShown: false, path: [] }, other)).toBe('dimmed')
  expect(cardFlightRole({ targetCardId: target, dimsOthers: false, isFocusShown: true, path: [] }, target)).toBe('target')
  expect(cardFlightRole({ targetCardId: undefined, dimsOthers: false, isFocusShown: false, path: [] }, other)).toBe('flying')
})
