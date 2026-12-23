/**
 * Camera rules: zoom steps, revealing a card, fitting all cards, wheel zoom and how much of a card is on screen.
 * Ported from OpenAtelier 1.x `client-core/src/layout/camera.ts` (1.20.1-alpha); the flight animation and the zoom tiers
 * stay in 1.x until 1b needs them. Wheel zoom follows the frozen spec (`画布UI设计/整窗画布.html` 2466–2476).
 * @module
 */
import {
  ACTUAL_SIZE, boundsOf, viewportOf, ZOOM_MAX, ZOOM_MIN, zoomCameraAt,
  type AreaSize, type Camera, type Point, type WorldRect,
} from './world.ts'

// 0.5 multiplied and divided a few times can come out as 0.4999999.
const EPSILON = 1e-6
/** From this zoom on, card content is readable and takes pointer and keyboard input (owner decision 0217). */
export const READABLE_ZOOM = 0.5
/** Below this zoom each card becomes its summary face (spec 1-08, 「缩放三档」). */
export const SUMMARY_ZOOM = 0.3
/** Below this zoom each card is only a block of its kind's color (S6 6 色块档, owner 12-17). */
export const BLOCK_ZOOM = 0.15
/** Going down a tier waits this much further below its edge, so a zoom resting on an edge does not flicker. */
const TIER_HYSTERESIS = 0.03

/**
 * The CSS transform of the world layer under a camera: world point (x, y) lands on the screen at the area's top left.
 * @param camera - where the camera looks and how far it zooms.
 * @returns the transform for the layer's style.
 */
export function worldLayerTransform(camera: Camera): string {
  return `translate(${String(-camera.x * camera.zoom)}px, ${String(-camera.y * camera.zoom)}px) scale(${String(camera.zoom)})`
}

/**
 * How cards draw at a zoom (画布交互规格 2, S6 6): as usual; view only (C5); as a summary face; as a block of color.
 */
export type ZoomTier = 'normal' | 'view' | 'summary' | 'block'

/** Each tier from the top down, with the least zoom it holds from. */
const TIER_FLOORS: readonly { readonly tier: ZoomTier; readonly floor: number }[] = [
  { tier: 'normal', floor: READABLE_ZOOM },
  { tier: 'view', floor: SUMMARY_ZOOM },
  { tier: 'summary', floor: BLOCK_ZOOM },
  { tier: 'block', floor: 0 },
]

/**
 * The tier at a zoom. Going up takes the edge itself; going down takes 3% beyond it.
 * @param zoom - the camera zoom.
 * @param previous - the tier before this zoom.
 * @returns the tier.
 */
export function zoomTier(zoom: number, previous: ZoomTier): ZoomTier {
  const reached = TIER_FLOORS.findIndex(({ floor }) => zoom >= floor - EPSILON)
  const previousIndex = TIER_FLOORS.findIndex(({ tier }) => tier === previous)
  const reachedTier = TIER_FLOORS[reached]?.tier ?? 'block'
  // Only one tier down stays: the one just above, while the zoom is within the hysteresis below its floor.
  const isJustBelowPrevious = previousIndex === reached - 1
  const previousFloor = TIER_FLOORS[previousIndex]?.floor ?? 0
  const staysPrevious = isJustBelowPrevious && zoom >= previousFloor - TIER_HYSTERESIS - EPSILON
  return staysPrevious ? previous : reachedTier
}

// Zoom steps of the zoom buttons: every 10% from 10% to 200%. Dividing the step index keeps 0.3 exact.
const STEPS_PER_ACTUAL_SIZE = 10
const ZOOM_STEPS: readonly number[] = Array.from(
  { length: Math.round(ZOOM_MAX * STEPS_PER_ACTUAL_SIZE) },
  (_, index) => (index + 1) / STEPS_PER_ACTUAL_SIZE,
)
// Screen margin kept around a revealed card, so it does not touch the viewport edge (1.x design 3.1).
const REVEAL_MARGIN_PX = 28
// Screen margin around everything when fitting all cards (1.x design 3.6).
const FIT_MARGIN_PX = 48
const BOTH_SIDES = 2
// A mouse wheel notch moves one zoom step, like the zoom buttons; a trackpad pinch zooms continuously (spec 1-06).
const WHEEL_NOTCH_DELTA = 40
const PINCH_ZOOM_RATE = 0.01
const PIXEL_DELTA_MODE = 0
/** A card with at least this share of itself showing is in the window (镜头过渡规格 8, owner 2026-12-23). */
const IN_WINDOW_CARD_SHARE = 0.5
/** So is one filling at least this share of the canvas area, as a card larger than the window does. */
const IN_WINDOW_AREA_SHARE = 0.5

/**
 * The next zoom step up or down from the current zoom; between two steps it goes to the nearest one that way.
 * @param zoom - the current zoom.
 * @param direction - 1 to zoom in, -1 to zoom out.
 * @returns the next step, or the limit when already there.
 */
export function nextZoomStep(zoom: number, direction: 1 | -1): number {
  if (direction > 0) return ZOOM_STEPS.find(step => step > zoom + EPSILON) ?? ZOOM_MAX
  return ZOOM_STEPS.findLast(step => step < zoom - EPSILON) ?? ZOOM_MIN
}

/** The parts of a wheel event that decide a zoom. */
export interface WheelDelta {
  readonly deltaX: number
  readonly deltaY: number
  readonly deltaMode: number
}

/**
 * How far the wheel turned, negative to zoom in. macOS sends a mouse wheel turned with ⇧ held as a sideways scroll, and
 * the zoom wheel holds ⇧⌘ (owner 2026-12-18), so the longer axis is the turn.
 * @param wheel - the event's deltas.
 * @returns the turn.
 */
function wheelTurn(wheel: WheelDelta): number {
  return Math.abs(wheel.deltaX) > Math.abs(wheel.deltaY) ? wheel.deltaX : wheel.deltaY
}

/** A pinch that comes this near 100% rests there (owner 2026-12-16: ±3%), so a hand can stop on the exact actual size. */
const ACTUAL_SIZE_DETENT = 0.03

/** What one ⇧⌘ + wheel or pinch event does: the camera to show, and the zoom the hand has pinched to. */
export interface WheelZoom {
  readonly camera: Camera
  /** Differs from the camera's zoom while a pinch rests at 100%; the next pinch event goes on from here. */
  readonly handZoom: number
}

/**
 * Zoom by one ⇧⌘ + wheel or pinch event around the pointer: a wheel notch goes one 10% step, a pinch zooms smoothly and
 * rests at 100% while the hand is within 3% of it.
 * @param camera - the camera.
 * @param wheel - the event's delta and delta mode.
 * @param anchor - the pointer, in screen pixels relative to the canvas area.
 * @param handZoom - where the pinch so far has taken the hand; the camera's zoom when no pinch is going on.
 * @returns the camera to show and the hand's zoom.
 */
export function wheelZoomedCamera(camera: Camera, wheel: WheelDelta, anchor: Point, handZoom: number): WheelZoom {
  const turn = wheelTurn(wheel)
  const isWheelNotch = wheel.deltaMode !== PIXEL_DELTA_MODE || Math.abs(turn) >= WHEEL_NOTCH_DELTA
  if (isWheelNotch) {
    const stepped = zoomCameraAt(camera, anchor, nextZoomStep(camera.zoom, turn < 0 ? 1 : -1))
    return { camera: stepped, handZoom: stepped.zoom }
  }
  const pinched = zoomCameraAt(camera, anchor, handZoom * Math.exp(-turn * PINCH_ZOOM_RATE))
  const isNearActualSize = Math.abs(pinched.zoom - ACTUAL_SIZE) <= ACTUAL_SIZE_DETENT
  const shown = isNearActualSize ? zoomCameraAt(camera, anchor, ACTUAL_SIZE) : pinched
  return { camera: shown, handZoom: pinched.zoom }
}

/**
 * Zoom around the middle of the canvas area.
 * @param camera - the camera.
 * @param area - the canvas area size.
 * @param zoom - the wanted zoom.
 * @returns the new camera.
 */
export function zoomAroundCenter(camera: Camera, area: AreaSize, zoom: number): Camera {
  return zoomCameraAt(camera, { x: area.width / BOTH_SIDES, y: area.height / BOTH_SIDES }, zoom)
}

/** How far one axis must move so that [start, start + length) shows; a range longer than the view aligns its start. */
function shiftToShow(range: { start: number; length: number }, view: { start: number; length: number }, margin: number): number {
  const isTooLong = range.length + margin * BOTH_SIDES > view.length
  if (isTooLong || range.start - margin < view.start) return range.start - margin - view.start
  const overflow = range.start + range.length + margin - (view.start + view.length)
  return overflow > 0 ? overflow : 0
}

/**
 * The least camera move that shows the whole rectangle at the same zoom.
 * @param camera - the camera.
 * @param rect - the card.
 * @param area - the canvas area size.
 * @returns the camera; the same object when the rectangle already shows.
 */
export function cameraShowing(camera: Camera, rect: WorldRect, area: AreaSize): Camera {
  const viewport = viewportOf(camera, area)
  const margin = REVEAL_MARGIN_PX / camera.zoom
  const dx = shiftToShow({ start: rect.x, length: rect.w }, { start: viewport.x, length: viewport.w }, margin)
  const dy = shiftToShow({ start: rect.y, length: rect.h }, { start: viewport.y, length: viewport.h }, margin)
  if (dx === 0 && dy === 0) return camera
  return { ...camera, x: camera.x + dx, y: camera.y + dy }
}

/** The camera at 100% showing the rectangle: centered when it fits, else top-left aligned with a margin. */
function cameraAtActualSize(rect: WorldRect, area: AreaSize): Camera {
  const canFitWidth = rect.w + REVEAL_MARGIN_PX * BOTH_SIDES <= area.width
  const canFitHeight = rect.h + REVEAL_MARGIN_PX * BOTH_SIDES <= area.height
  return {
    x: canFitWidth ? rect.x + rect.w / BOTH_SIDES - area.width / BOTH_SIDES : rect.x - REVEAL_MARGIN_PX,
    y: canFitHeight ? rect.y + rect.h / BOTH_SIDES - area.height / BOTH_SIDES : rect.y - REVEAL_MARGIN_PX,
    zoom: ACTUAL_SIZE,
  }
}

/**
 * The camera that brings a card into view: back to 100% and centered when zoomed below readable, else the least move
 * that shows it whole.
 * @param camera - the camera.
 * @param rect - the card.
 * @param area - the canvas area size.
 * @returns the camera; the same object when the card already shows.
 */
export function cameraRevealing(camera: Camera, rect: WorldRect, area: AreaSize): Camera {
  if (camera.zoom < READABLE_ZOOM - EPSILON) return cameraAtActualSize(rect, area)
  return cameraShowing(camera, rect, area)
}

/**
 * The camera that frames all rectangles with a margin, at most 100% and at least 10%.
 * @param rects - the rectangles.
 * @param area - the canvas area size.
 * @returns the camera, or undefined when there is nothing to frame.
 */
export function cameraFitting(rects: readonly WorldRect[], area: AreaSize): Camera | undefined {
  const bounds = boundsOf(rects)
  if (bounds === undefined) return undefined
  const roomWidth = Math.max(1, area.width - FIT_MARGIN_PX * BOTH_SIDES)
  const roomHeight = Math.max(1, area.height - FIT_MARGIN_PX * BOTH_SIDES)
  const fit = Math.min(roomWidth / bounds.w, roomHeight / bounds.h)
  const zoom = Math.min(ACTUAL_SIZE, Math.max(ZOOM_MIN, fit))
  return {
    x: bounds.x + bounds.w / BOTH_SIDES - area.width / BOTH_SIDES / zoom,
    y: bounds.y + bounds.h / BOTH_SIDES - area.height / BOTH_SIDES / zoom,
    zoom,
  }
}

/** How large a part of a rectangle lies inside the viewport, in world units. */
function visibleAreaOf(viewport: WorldRect, rect: WorldRect): number {
  const width = Math.min(rect.x + rect.w, viewport.x + viewport.w) - Math.max(rect.x, viewport.x)
  const height = Math.min(rect.y + rect.h, viewport.y + viewport.h) - Math.max(rect.y, viewport.y)
  return Math.max(0, width) * Math.max(0, height)
}

/**
 * The share (0–1) of a card's own area that lies inside the viewport.
 * @param camera - the camera.
 * @param rect - the card.
 * @param area - the canvas area size.
 * @returns the visible share.
 */
export function visibleShareOf(camera: Camera, rect: WorldRect, area: AreaSize): number {
  return visibleAreaOf(viewportOf(camera, area), rect) / (rect.w * rect.h)
}

/**
 * Whether a card is in the window, so that going to it leaves the camera alone (镜头过渡规格 8, owner 2026-12-23): half of
 * it shows, or it fills half of the canvas area.
 * @param camera - the camera.
 * @param rect - the card.
 * @param area - the canvas area size.
 * @returns whether it counts as in the window.
 */
export function isCardInWindow(camera: Camera, rect: WorldRect, area: AreaSize): boolean {
  const viewport = viewportOf(camera, area)
  const visible = visibleAreaOf(viewport, rect)
  return visible >= rect.w * rect.h * IN_WINDOW_CARD_SHARE || visible >= viewport.w * viewport.h * IN_WINDOW_AREA_SHARE
}
