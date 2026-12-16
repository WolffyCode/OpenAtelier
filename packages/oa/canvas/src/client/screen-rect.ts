/**
 * Rectangles between the world and the screen, for cards pinned to the screen: the camera turns one into the other,
 * and a pinned card always stays inside the canvas area.
 * @module
 */
import type { AreaSize, Camera, WorldRect } from '../layout/world.ts'
import type { ScreenRect } from '../types.ts'

/**
 * Where a world rectangle is seen.
 * @param rect - in world coordinates.
 * @param camera - the camera.
 * @returns the same rectangle on the screen.
 */
export function screenRectOf(rect: WorldRect, camera: Camera): ScreenRect {
  return { x: (rect.x - camera.x) * camera.zoom, y: (rect.y - camera.y) * camera.zoom, w: rect.w * camera.zoom, h: rect.h * camera.zoom }
}

/**
 * The world rectangle seen at a screen rectangle.
 * @param rect - on the screen.
 * @param camera - the camera.
 * @returns the same rectangle in world coordinates.
 */
export function worldRectOf(rect: ScreenRect, camera: Camera): WorldRect {
  return { x: camera.x + rect.x / camera.zoom, y: camera.y + rect.y / camera.zoom, w: rect.w / camera.zoom, h: rect.h / camera.zoom }
}

/**
 * A screen rectangle moved, and shrunk when larger, so it lies wholly inside the canvas area.
 * @param rect - on the screen; its other fields are kept.
 * @param area - the canvas area.
 * @returns the rectangle inside the area.
 */
export function clampedIntoArea<Rect extends ScreenRect>(rect: Rect, area: AreaSize): Rect {
  const w = Math.min(rect.w, area.width)
  const h = Math.min(rect.h, area.height)
  return { ...rect, x: Math.min(Math.max(rect.x, 0), area.width - w), y: Math.min(Math.max(rect.y, 0), area.height - h), w, h }
}
