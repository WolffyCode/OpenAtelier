/**
 * World coordinates of the canvas: cards sit in one world measured in pixels at 100% zoom, and the camera decides
 * which part of it the canvas area shows. Ported from OpenAtelier 1.x `client-core/src/layout/world.ts` (1.20.1-alpha),
 * without the grid cells 2.0 no longer has. Host storage and the browser both use these pure functions.
 * @module
 */

/** A rectangle in the world: top-left `x`, `y`, width `w`, height `h`, in pixels at 100% zoom. */
export interface WorldRect {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

/** A point in the world, or in the canvas area when it holds screen pixels. */
export interface Point {
  readonly x: number
  readonly y: number
}

/** A width and a height in pixels. */
export interface Extent {
  readonly w: number
  readonly h: number
}

/** The camera: which world point the top-left corner of the canvas area shows, and the zoom (1 is 100%). */
export interface Camera {
  readonly x: number
  readonly y: number
  readonly zoom: number
}

/** The pixel size of the canvas area. */
export interface AreaSize {
  readonly width: number
  readonly height: number
}

/** Pixels at each edge of the canvas area that something lies over: the shell's bars (S11 1.3). */
export interface AreaInsets {
  readonly top: number
  readonly right: number
  readonly bottom: number
  readonly left: number
}

/** Nothing lies over the area. */
export const NO_INSETS: AreaInsets = { top: 0, right: 0, bottom: 0, left: 0 }

/**
 * The size of the part of the area the insets leave free.
 * @param area - the canvas area size.
 * @param insets - what lies over each edge.
 * @returns the free part's size, at least one pixel each way.
 */
export function usableAreaOf(area: AreaSize, insets: AreaInsets): AreaSize {
  return { width: Math.max(1, area.width - insets.left - insets.right), height: Math.max(1, area.height - insets.top - insets.bottom) }
}

/**
 * The camera as the free part of the area sees it: its world origin at the free part's top-left corner.
 * @param camera - the camera of the whole area.
 * @param insets - what lies over each edge.
 * @returns the same view, from the free part's corner.
 */
export function cameraInsideInsets(camera: Camera, insets: AreaInsets): Camera {
  return { x: camera.x + insets.left / camera.zoom, y: camera.y + insets.top / camera.zoom, zoom: camera.zoom }
}

/**
 * The whole area's camera from one the free part sees.
 * @param camera - a camera of the free part.
 * @param insets - what lies over each edge.
 * @returns the camera of the whole area that shows the free part so.
 */
export function cameraOutsideInsets(camera: Camera, insets: AreaInsets): Camera {
  return { x: camera.x - insets.left / camera.zoom, y: camera.y - insets.top / camera.zoom, zoom: camera.zoom }
}

/** Lowest zoom: 10%. */
export const ZOOM_MIN = 0.1
/** Highest zoom: 200%. */
export const ZOOM_MAX = 2
/** 100%. */
export const ACTUAL_SIZE = 1

/**
 * Gap kept between cards placed automatically. It follows openIdea's island inset; cards are small and many, so a
 * closer gap would blur which card is which.
 */
export const CARD_GAP = 12

/** A card's header height; the stylesheet draws the same height (Canvas.module.css `.head`). */
export const CARD_HEAD_HEIGHT = 38

/** The camera of a new canvas: the world origin at the top-left of the canvas area, 100%. */
export const HOME_CAMERA: Camera = { x: 0, y: 0, zoom: ACTUAL_SIZE }

/**
 * Clamp a zoom into 10%–200%.
 * @param zoom - the wanted zoom.
 * @returns the zoom inside the allowed range.
 */
export function clampZoom(zoom: number): number {
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoom))
}

/**
 * The part of the world the camera shows.
 * @param camera - the camera.
 * @param area - the canvas area size.
 * @returns the visible world rectangle.
 */
export function viewportOf(camera: Camera, area: AreaSize): WorldRect {
  return { x: camera.x, y: camera.y, w: area.width / camera.zoom, h: area.height / camera.zoom }
}

/**
 * The world point under a point of the canvas area.
 * @param camera - the camera.
 * @param screen - screen pixels relative to the top-left of the canvas area.
 * @returns the world point.
 */
export function worldPointAt(camera: Camera, screen: Point): Point {
  return { x: camera.x + screen.x / camera.zoom, y: camera.y + screen.y / camera.zoom }
}

/**
 * Zoom around a point of the canvas area: the world point under it stays put.
 * @param camera - the camera.
 * @param screen - the anchor, in screen pixels relative to the canvas area.
 * @param zoom - the wanted zoom; it is clamped.
 * @returns the new camera.
 */
export function zoomCameraAt(camera: Camera, screen: Point, zoom: number): Camera {
  const next = clampZoom(zoom)
  const anchor = worldPointAt(camera, screen)
  return { x: anchor.x - screen.x / next, y: anchor.y - screen.y / next, zoom: next }
}

/**
 * Pan by a screen delta: the world follows the pointer, so the camera moves the other way.
 * @param camera - the camera.
 * @param delta - how far the pointer moved, in screen pixels.
 * @returns the new camera.
 */
export function pannedCamera(camera: Camera, delta: Point): Camera {
  return { ...camera, x: camera.x - delta.x / camera.zoom, y: camera.y - delta.y / camera.zoom }
}

/**
 * Whether two rectangles overlap; touching edges do not count.
 * @param first - one rectangle.
 * @param second - the other.
 * @returns true when they share area.
 */
export function rectsOverlap(first: WorldRect, second: WorldRect): boolean {
  const isApartHorizontally = first.x + first.w <= second.x || second.x + second.w <= first.x
  const isApartVertically = first.y + first.h <= second.y || second.y + second.h <= first.y
  return !isApartHorizontally && !isApartVertically
}

/**
 * The smallest rectangle around all given ones.
 * @param rects - the rectangles.
 * @returns their bounds, or undefined when there are none.
 */
export function boundsOf(rects: readonly WorldRect[]): WorldRect | undefined {
  const [first, ...rest] = rects
  if (first === undefined) return undefined
  const left = Math.min(first.x, ...rest.map(rect => rect.x))
  const top = Math.min(first.y, ...rest.map(rect => rect.y))
  const right = Math.max(first.x + first.w, ...rest.map(rect => rect.x + rect.w))
  const bottom = Math.max(first.y + first.h, ...rest.map(rect => rect.y + rect.h))
  return { x: left, y: top, w: right - left, h: bottom - top }
}
