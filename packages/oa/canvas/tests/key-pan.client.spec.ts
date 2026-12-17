// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { cameraInExtent, FREE_EXTENT, type CanvasExtent } from '../src/extent.ts'
import type { BoundsHit } from '../src/layout/placement.ts'
import { pannedCamera, type Camera, type Point } from '../src/layout/world.ts'
import { KEY_PAN, KeyPanModel } from '../src/client/key-pan.ts'

const CARD_AREA = { x: 12, y: 46, w: 1416, h: 842 }
/** A canvas growing to the right, its range starting at the card area's left (S14 二). */
const RIGHTWARD: CanvasExtent = { mode: 'right', bounds: { left: 0, top: 0, bottom: CARD_AREA.h } }
const AT_RIGHTWARD_START: Camera = { x: -CARD_AREA.x, y: -CARD_AREA.y, zoom: 1 }

interface RigOptions {
  readonly isReduced?: boolean
  /** Whether an arrow let go under ⌘ sends a key-up: not on macOS. */
  readonly isKeyUpSent?: boolean
  readonly extent?: CanvasExtent
  readonly camera?: Camera
}

/** A hand-driven clock and a camera kept in the range as the real one keeps it: frames run when the test says. */
function rig(options: RigOptions = {}) {
  let now = 0
  let pending: ((at: number) => void) | undefined
  const extent = options.extent ?? FREE_EXTENT
  let camera: Camera = options.camera ?? { x: 0, y: 0, zoom: 1 }
  const start = camera
  const pans: Point[] = []
  const arranging: boolean[] = []
  const shownEdges: (readonly BoundsHit[])[] = []
  const keyboard = new EventTarget()
  const model = new KeyPanModel({
    motion: {
      frame: (run) => {
        pending = run
        return () => { if (pending === run) pending = undefined }
      },
      now: () => now,
      isReduced: () => options.isReduced === true,
    },
    camera: { getSnapshot: () => camera },
    panBy: (move) => {
      pans.push(move)
      if (extent.mode === 'fixed') return
      camera = cameraInExtent(pannedCamera(camera, move), extent, CARD_AREA)
    },
    extent: () => extent,
    cardArea: () => CARD_AREA,
    showEdges: (edges) => { shownEdges.push(edges) },
    reportArranging: (isArranging) => { arranging.push(isArranging) },
    keyboard,
    isKeyUpSent: options.isKeyUpSent ?? true,
  })
  /** Run frames every 16 ms until the given time; a callback can act at each frame time first. */
  const runUntil = (until: number, each?: (at: number) => void): void => {
    while (now < until) {
      now = Math.min(until, now + 16)
      each?.(now)
      const run = pending
      pending = undefined
      run?.(now)
    }
  }
  const key = (type: 'keydown' | 'keyup', code: string, repeat = false): void => {
    keyboard.dispatchEvent(new KeyboardEvent(type, { code, repeat }))
  }
  /** How far the view moved, in screen pixels: the camera's move from where it started, at its zoom. */
  const viewMoved = (): Point => ({ x: (camera.x - start.x) * camera.zoom, y: (camera.y - start.y) * camera.zoom })
  const keyboardBlur = (): void => { keyboard.dispatchEvent(new Event('blur')) }
  const edgesNow = (): readonly BoundsHit[] => shownEdges.at(-1) ?? []
  return {
    model, runUntil, key, keyboardBlur, viewMoved, pans, arranging, edgesNow,
    camera: () => camera, isRunning: () => pending !== undefined,
  }
}

/** The distance a move held at full speed covers while it comes to rest: speed × time / 3 for a (1 − t)² fall. */
const REST_PX = KEY_PAN.pxPerSecond * KEY_PAN.restMs / 1000 / 3
const PX_PER_MS = KEY_PAN.pxPerSecond / 1000

describe('moving the canvas with ⇧⌘ and an arrow (画布交互规格 6.1)', () => {
  it('steps the view 120 screen pixels in 120 ms on a press, and the minimap shows while it moves', () => {
    const r = rig()
    r.model.press('right')
    r.runUntil(48, (at) => { if (at === 48) r.key('keyup', 'ArrowRight') })
    r.runUntil(KEY_PAN.stepMs)
    expect(r.viewMoved().x).toBeCloseTo(KEY_PAN.stepPx, 6)
    expect(r.viewMoved().y).toBe(0)
    r.runUntil(400)
    expect(r.viewMoved().x).toBeCloseTo(KEY_PAN.stepPx, 6)
    expect(r.isRunning()).toBe(false)
    expect(r.arranging).toEqual([true, false])
  })

  it('steps 120 screen pixels at 50% too, twice as far on the canvas', () => {
    const r = rig({ camera: { x: 0, y: 0, zoom: 0.5 } })
    r.model.press('down')
    r.key('keyup', 'ArrowDown')
    r.runUntil(200)
    expect(r.viewMoved().y).toBeCloseTo(KEY_PAN.stepPx, 6)
    expect(r.camera().y).toBeCloseTo(KEY_PAN.stepPx * 2, 6)
  })

  it('moves on at 900 pixels a second once held 0.3 s, and comes to rest within 0.12 s of the release', () => {
    const r = rig()
    r.model.press('down')
    r.runUntil(1000)
    r.key('keyup', 'ArrowDown')
    const atRelease = r.viewMoved().y
    expect(atRelease).toBeCloseTo(KEY_PAN.stepPx + (1000 - KEY_PAN.holdAfterMs) * PX_PER_MS, 6)
    r.runUntil(1000 + KEY_PAN.restMs + 16)
    expect(r.viewMoved().y - atRelease).toBeCloseTo(REST_PX, 6)
    expect(r.isRunning()).toBe(false)
  })

  it('moves both ways at once, each at its own speed, for two arrows held', () => {
    const r = rig()
    r.model.press('left')
    r.model.press('up')
    r.runUntil(600)
    const expected = -(KEY_PAN.stepPx + (600 - KEY_PAN.holdAfterMs) * PX_PER_MS)
    expect(r.viewMoved().x).toBeCloseTo(expected, 6)
    expect(r.viewMoved().y).toBeCloseTo(expected, 6)
  })

  it('lets every arrow go with ⇧ or ⌘', () => {
    const r = rig()
    r.model.press('right')
    r.runUntil(500)
    r.key('keyup', 'MetaLeft')
    r.runUntil(500 + KEY_PAN.restMs + 16)
    expect(r.isRunning()).toBe(false)
  })

  describe('on macOS, which sends no key-up for an arrow let go under ⌘', () => {
    it('moves on from the first repeat past the wait, and takes an arrow no longer repeated as let go', () => {
      const r = rig({ isKeyUpSent: false })
      r.model.press('right')
      // The system repeats a held key after its own wait (here 0.4 s), then every 32 ms.
      r.runUntil(1000, (at) => { if (at >= 400 && at % 32 === 0) r.key('keydown', 'ArrowRight', true) })
      expect(r.viewMoved().x).toBeCloseTo(KEY_PAN.stepPx + (1000 - 416) * PX_PER_MS, 6)
      r.runUntil(1400)
      expect(r.isRunning()).toBe(false)
    })

    it('takes a press never repeated as a press: the 120-pixel step and no more, even with ⌘ still down', () => {
      const r = rig({ isKeyUpSent: false })
      r.model.press('right')
      r.runUntil(200)
      r.model.press('right')
      r.runUntil(2000)
      expect(r.viewMoved().x).toBeCloseTo(KEY_PAN.stepPx * 2, 6)
      expect(r.isRunning()).toBe(false)
      expect(r.arranging).toEqual([true, false])
    })
  })

  it('stops at once when the window loses the keyboard, and takes no other key as a release', () => {
    const r = rig()
    r.model.press('right')
    r.runUntil(48)
    r.key('keyup', 'Tab')
    r.runUntil(64)
    expect(r.isRunning()).toBe(true)
    r.keyboardBlur()
    const moved = r.viewMoved().x
    r.runUntil(400)
    expect(r.viewMoved().x).toBe(moved)
    expect(r.isRunning()).toBe(false)
    expect(r.arranging).toEqual([true, false])
  })

  it('jumps 120 at once and stops at once with reduced motion', () => {
    const r = rig({ isReduced: true })
    r.model.press('right')
    expect(r.viewMoved().x).toBe(KEY_PAN.stepPx)
    r.key('keyup', 'ArrowRight')
    r.runUntil(200)
    expect(r.viewMoved().x).toBe(KEY_PAN.stepPx)
    expect(r.isRunning()).toBe(false)
  })

  describe('in the range of a canvas growing to the right (S14 五)', () => {
    it('does not go back past the range\'s start, and lights that edge as long as the card area shows it', () => {
      const r = rig({ extent: RIGHTWARD, camera: AT_RIGHTWARD_START })
      r.model.press('left')
      r.key('keyup', 'ArrowLeft')
      r.runUntil(32)
      expect(r.viewMoved()).toEqual({ x: 0, y: 0 })
      expect(r.edgesNow()).toEqual([{ side: 'left', at: 0, from: 0, to: CARD_AREA.h }])
      r.runUntil(KEY_PAN.edgeLitMs)
      expect(r.edgesNow()).toHaveLength(1)
      r.runUntil(KEY_PAN.edgeLitMs + 32)
      expect(r.edgesNow()).toEqual([])
      expect(r.isRunning()).toBe(false)
    })

    it('goes as far as the range lets it, then lights the edge', () => {
      const r = rig({ extent: RIGHTWARD, camera: { ...AT_RIGHTWARD_START, x: AT_RIGHTWARD_START.x + 50 } })
      r.model.press('left')
      r.key('keyup', 'ArrowLeft')
      r.runUntil(200)
      expect(r.viewMoved().x).toBe(-50)
      expect(r.edgesNow().map(edge => edge.side)).toEqual(['left'])
    })

    it('does not move up or down, and lights the edge pressed toward', () => {
      const r = rig({ extent: RIGHTWARD, camera: AT_RIGHTWARD_START })
      r.model.press('down')
      r.key('keyup', 'ArrowDown')
      r.runUntil(32)
      expect(r.viewMoved()).toEqual({ x: 0, y: 0 })
      expect(r.edgesNow()).toEqual([{ side: 'bottom', at: CARD_AREA.h, from: 0, to: CARD_AREA.w }])
    })

    it('keeps the edge lit while the arrow is held against it, and moves the other way held meanwhile', () => {
      const r = rig({ extent: RIGHTWARD, camera: AT_RIGHTWARD_START })
      r.model.press('down')
      r.model.press('right')
      r.runUntil(1000)
      expect(r.edgesNow().map(edge => edge.side)).toEqual(['bottom'])
      expect(r.viewMoved().x).toBeCloseTo(KEY_PAN.stepPx + (1000 - KEY_PAN.holdAfterMs) * PX_PER_MS, 6)
      expect(r.viewMoved().y).toBe(0)
    })
  })

  it('does not move a fixed canvas: one pan for the camera to say why, no edge, no minimap', () => {
    const r = rig({ extent: { mode: 'fixed', bounds: { left: 0, top: 0, right: CARD_AREA.w, bottom: CARD_AREA.h } } })
    r.model.press('right')
    r.runUntil(400)
    expect(r.pans).toHaveLength(1)
    expect(r.edgesNow()).toEqual([])
    expect(r.arranging).toEqual([])
    expect(r.isRunning()).toBe(false)
  })
})
