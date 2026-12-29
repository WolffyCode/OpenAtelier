/**
 * Camera flights (C9, 镜头过渡规格 S3): where bringing a card to the user ends, and the way the camera goes there.
 * A near flight keeps the aimed-at point on a straight screen line while the zoom changes on a log scale, so nothing
 * swings out and back; a far one zooms out, pans and zooms in again on the van Wijk & Nuij smooth path (the one
 * `d3.interpolateZoom` uses), never below 50%, so no card changes tier on the way. Pure: the controller plays them.
 * @module
 */
import { READABLE_ZOOM, cameraRevealing, cameraShowing, isCardInWindow, visibleShareOf } from './camera.ts'
import { ACTUAL_SIZE, type AreaSize, type Camera, type Point, type WorldRect } from './world.ts'

/** How long a near flight lasts, at least and at most (S3 2.4). */
export const CAMERA_NEAR_MS = [240, 480] as const
/** How long a far flight lasts, at least and at most (S3 3). */
export const CAMERA_FAR_MS = [500, 800] as const
/** A bounded canvas pans straight even to a far card, 240 + 0.12 ms a screen pixel, within this (S14 六). */
export const CAMERA_PAN_MS = [240, 600] as const
/** A target further than this many window widths from the middle of the view is far (S3 3). */
export const FAR_SCREENS = 1.2
/** A far flight zooms out no further than this, so cards keep their tier (S3 3). */
export const MIN_ZOOM_IN_FLIGHT = 0.5
/** A card already this close to the middle, in screen pixels, at the same zoom is not moved to it (S3 2.8). */
export const CENTER_SNAP_PX = 24
/** How long the focus frame takes to fade in (S3 2.2). */
export const FOCUS_FADE_MS = 260
/** How long cards cross-fade when they change tier (S3 2.7). */
export const TIER_CROSSFADE_MS = 140
/** With reduced motion the camera jumps and the canvas fades in this long (S3 2.10). */
export const REDUCED_MOTION_FADE_MS = 120

// Near flight duration: a base, plus per screen pixel moved, plus per halving or doubling of the zoom (S3 2.4).
const NEAR_BASE_MS = 240
const NEAR_MS_PER_PIXEL = 0.12
const NEAR_MS_PER_OCTAVE = 160
// Far flight duration: a base plus per unit of the smooth path's length S (S3 3).
const FAR_BASE_MS = 420
const FAR_MS_PER_LENGTH = 110
// How much the far path zooms out relative to how far it pans (van Wijk & Nuij ρ, S3 3).
const RHO = 1.4
// The focus frame starts fading in this far through a flight (S3 2.6, 3).
const NEAR_FOCUS_AT = 0.6
const FAR_FOCUS_AT = 0.75
// Curves of the two flights (S3 2.5, 3): near starts gently and lands long and soft; far is symmetric.
const NEAR_EASE = [0.25, 0.1, 0.1, 1] as const
const FAR_EASE = [0.45, 0, 0.2, 1] as const
const BEZIER_STEPS = 40
const HALF = 0.5
const ZOOM_EPSILON = 0.001

/** One flight: how long it lasts and the camera at each point of it. */
export interface CameraFlight {
  readonly kind: 'near' | 'far'
  readonly durationMs: number
  /**
   * The camera at a point of the flight.
   * @param progress - 0 at the start to 1 at the end, in time; the curve is applied here.
   */
  readonly at: (progress: number) => Camera
  /** How far through the flight, in time, the target's focus frame starts fading in. */
  readonly focusAt: number
  /** Whether the other cards are dimmed until the focus frame comes. */
  readonly dimsOthers: boolean
  /** How far through the flight cards change tier: at once when zooming in, at the very end when zooming out. */
  readonly tierAt: 0 | 1
}

/**
 * A cubic Bézier timing curve, as CSS `cubic-bezier(x1, y1, x2, y2)`.
 * @param curve - the two control points.
 * @returns the eased value of a time fraction.
 */
export function cubicBezier(curve: readonly [number, number, number, number]): (time: number) => number {
  const [x1, y1, x2, y2] = curve
  const along = (t: number, first: number, second: number): number => {
    const rest = 1 - t
    return 3 * first * t * rest * rest + 3 * second * t * t * rest + t * t * t
  }
  return (time) => {
    let low = 0
    let high = 1
    for (let step = 0; step < BEZIER_STEPS; step += 1) {
      const middle = (low + high) * HALF
      if (along(middle, x1, x2) < time) low = middle
      else high = middle
    }
    return along((low + high) * HALF, y1, y2)
  }
}

const nearEase = cubicBezier(NEAR_EASE)
const farEase = cubicBezier(FAR_EASE)

const lerp = (from: number, to: number, share: number): number => from + (to - from) * share
const clamp = (value: number, [low, high]: readonly [number, number]): number => Math.min(high, Math.max(low, value))

function screenOf(camera: Camera, point: Point): Point {
  return { x: (point.x - camera.x) * camera.zoom, y: (point.y - camera.y) * camera.zoom }
}

/**
 * Where bringing a card to the user ends (S3 2.1): the card in the middle of the canvas area at the same zoom, back to
 * 100% first when zoomed below readable; a card larger than the area that way shows from its top or left edge.
 * @param camera - the camera now.
 * @param rect - the card.
 * @param area - the canvas area.
 * @returns the camera.
 */
export function cameraCentering(camera: Camera, rect: WorldRect, area: AreaSize): Camera {
  const zoom = camera.zoom < READABLE_ZOOM ? ACTUAL_SIZE : camera.zoom
  const centered = { x: rect.x + rect.w * HALF - area.width * HALF / zoom, y: rect.y + rect.h * HALF - area.height * HALF / zoom }
  return { x: Math.min(centered.x, rect.x), y: Math.min(centered.y, rect.y), zoom }
}

/**
 * Why the camera goes to a card (镜头过渡规格 1, 8): `aim`, the user asked for the camera itself to go there (⇧⌘2);
 * `switch`, the user opened or went to a card that is already open; `show`, the card was just made; `browse`, the user
 * goes through a list and the card is where what they pressed shows.
 */
export type CameraMove = 'aim' | 'switch' | 'show' | 'browse'

/** Where bringing a card to the user ends, and whether that puts the card in the middle. */
export interface CameraDestination {
  readonly to: Camera
  readonly isCentered: boolean
}

/**
 * Where the camera ends for a card. Aimed at, the card goes to the middle. Switched to, a card in the window leaves the
 * camera alone, one that shows less moves it only as far as shows it whole, and one out of sight goes to the middle.
 * Just made, the least move shows it whole and readable; browsed to, so does it unless the card is in the window.
 * @param camera - the camera now.
 * @param rect - the card.
 * @param area - the canvas area.
 * @param move - why the camera goes there.
 * @returns the end; its camera is the same object when nothing needs to move.
 */
export function cameraDestination(camera: Camera, rect: WorldRect, area: AreaSize, move: CameraMove): CameraDestination {
  if (move === 'show') return { to: cameraRevealing(camera, rect, area), isCentered: false }
  if (move === 'browse') {
    const to = isCardInWindow(camera, rect, area) ? camera : cameraRevealing(camera, rect, area)
    return { to, isCentered: false }
  }
  const isSwitch = move === 'switch'
  if (isSwitch && isCardInWindow(camera, rect, area)) return { to: camera, isCentered: false }
  const isPartlyInSight = visibleShareOf(camera, rect, area) > 0
  if (isSwitch && isPartlyInSight) return { to: cameraShowing(camera, rect, area), isCentered: false }
  return { to: cameraCentering(camera, rect, area), isCentered: true }
}

/**
 * Whether a move is too small to fly (S3 2.8): the zoom stays and the camera shifts less than {@link CENTER_SNAP_PX}.
 * @param from - the camera now.
 * @param to - where it would go.
 * @returns whether the camera stays.
 */
export function isWithinSnap(from: Camera, to: Camera): boolean {
  const isSameZoom = Math.abs(to.zoom - from.zoom) < ZOOM_EPSILON
  return isSameZoom && Math.hypot(to.x - from.x, to.y - from.y) * from.zoom < CENTER_SNAP_PX
}

/** The flight lands exactly on its two cameras; the curve's numeric solve only gets close. */
function endpointOr(progress: number, from: Camera, to: Camera, at: (progress: number) => Camera): Camera {
  if (progress <= 0) return from
  if (progress >= 1) return to
  return at(progress)
}

function nearFlight(from: Camera, to: Camera, anchor: Point): CameraFlight {
  const start = screenOf(from, anchor)
  const end = screenOf(to, anchor)
  const octaves = Math.abs(Math.log2(to.zoom / from.zoom))
  const pixels = Math.hypot(end.x - start.x, end.y - start.y)
  const at = (progress: number): Camera => {
    const share = nearEase(progress)
    const zoom = Math.exp(lerp(Math.log(from.zoom), Math.log(to.zoom), share))
    const screen = { x: lerp(start.x, end.x, share), y: lerp(start.y, end.y, share) }
    return { x: anchor.x - screen.x / zoom, y: anchor.y - screen.y / zoom, zoom }
  }
  return {
    kind: 'near',
    durationMs: clamp(NEAR_BASE_MS + NEAR_MS_PER_PIXEL * pixels + NEAR_MS_PER_OCTAVE * octaves, CAMERA_NEAR_MS),
    at: progress => endpointOr(progress, from, to, at),
    focusAt: NEAR_FOCUS_AT,
    dimsOthers: false,
    tierAt: to.zoom >= from.zoom ? 0 : 1,
  }
}

function farFlight(from: Camera, to: Camera, area: AreaSize): CameraFlight {
  // The path works on the view's middle in the world and its width in world units.
  const view = (camera: Camera) => ({
    x: camera.x + area.width * HALF / camera.zoom, y: camera.y + area.height * HALF / camera.zoom, w: area.width / camera.zoom,
  })
  const start = view(from)
  const end = view(to)
  const dx = end.x - start.x
  const dy = end.y - start.y
  const distance = Math.hypot(dx, dy)
  const rho2 = RHO * RHO
  const rho4 = rho2 * rho2
  const b0 = (end.w ** 2 - start.w ** 2 + rho4 * distance * distance) / (2 * start.w * rho2 * distance)
  const b1 = (end.w ** 2 - start.w ** 2 - rho4 * distance * distance) / (2 * end.w * rho2 * distance)
  const r0 = Math.log(Math.sqrt(b0 * b0 + 1) - b0)
  const r1 = Math.log(Math.sqrt(b1 * b1 + 1) - b1)
  const length = (r1 - r0) / RHO
  const highest = Math.max(from.zoom, to.zoom)
  const at = (progress: number): Camera => {
    const s = farEase(progress) * length
    const along = start.w / (rho2 * distance) * (Math.cosh(r0) * Math.tanh(RHO * s + r0) - Math.sinh(r0))
    const width = start.w * Math.cosh(r0) / Math.cosh(RHO * s + r0)
    const zoom = Math.max(MIN_ZOOM_IN_FLIGHT, Math.min(area.width / width, highest))
    const middle = { x: start.x + along * dx, y: start.y + along * dy }
    return { x: middle.x - area.width * HALF / zoom, y: middle.y - area.height * HALF / zoom, zoom }
  }
  return {
    kind: 'far',
    durationMs: clamp(FAR_BASE_MS + FAR_MS_PER_LENGTH * length, CAMERA_FAR_MS),
    at: progress => endpointOr(progress, from, to, at),
    focusAt: FAR_FOCUS_AT,
    dimsOthers: true,
    tierAt: to.zoom >= from.zoom ? 0 : 1,
  }
}

/** What a flight goes to. */
export interface FlightRequest {
  readonly from: Camera
  readonly to: Camera
  /** The world point the flight aims at: the card's middle, or the middle of the view it ends on. */
  readonly anchor: Point
  readonly area: AreaSize
  /** Whether the flight may take the far path: only towards a card (S3 3). */
  readonly toCard: boolean
  /** A canvas that does not zoom (S14 六): the flight only pans, a far one straight and dimming the others. */
  readonly panOnly?: boolean
}

/**
 * Plan the flight to a camera (S3 2.3–2.5, 3): far when aiming at a card more than {@link FAR_SCREENS} window widths
 * from the middle of the view while readable, near otherwise.
 * @param request - where from, where to, what it aims at and the canvas area.
 * @returns the flight.
 */
export function planFlight(request: FlightRequest): CameraFlight {
  const { from, to, anchor, area, toCard } = request
  const startScreen = screenOf(from, anchor)
  const offMiddle = Math.hypot(startScreen.x - area.width * HALF, startScreen.y - area.height * HALF)
  // An area not laid out yet has no width to fly a far path in.
  const hasArea = area.width > 0 && area.height > 0
  const isFar = toCard && hasArea && from.zoom >= MIN_ZOOM_IN_FLIGHT && offMiddle > FAR_SCREENS * area.width
  if (request.panOnly === true) return isFar ? farPanFlight(from, to, anchor) : nearFlight(from, to, anchor)
  return isFar ? farFlight(from, to, area) : nearFlight(from, to, anchor)
}

/**
 * The far flight of a canvas that does not zoom (S14 六): the near path's straight line, as long as the pixels it pans
 * ask, with the others dimmed and the focus frame coming at 75%, as on a far path.
 */
function farPanFlight(from: Camera, to: Camera, anchor: Point): CameraFlight {
  const start = screenOf(from, anchor)
  const end = screenOf(to, anchor)
  const pixels = Math.hypot(end.x - start.x, end.y - start.y)
  return {
    ...nearFlight(from, to, anchor),
    kind: 'far',
    durationMs: clamp(NEAR_BASE_MS + NEAR_MS_PER_PIXEL * pixels, CAMERA_PAN_MS),
    focusAt: FAR_FOCUS_AT,
    dimsOthers: true,
  }
}
