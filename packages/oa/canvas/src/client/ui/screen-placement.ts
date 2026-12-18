/**
 * Rectangles drawn in the world at a fixed screen size. The camera translates and scales the world; a maximized card
 * and its shade fill the canvas at 100% whatever the zoom, and a pinned card keeps its size, without leaving the world
 * and remounting the card's content.
 * @module
 */
import type { Camera } from '../../layout/world.ts'

/** Pinned cards stay above every card in the world, below a maximized card and its shade (CanvasStage). */
export const PINNED_Z_BASE = 1_000_000_000

/** Drawn at 100%: one CSS pixel of the card is one pixel on the screen. */
const ACTUAL_SIZE = 1

/** A rectangle drawn in world coordinates at a fixed screen scale: the world's own scale is undone with `scale`. */
export interface ScreenPlacement {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
  readonly scale: number
  readonly z: number
}

/**
 * Place a screen rectangle in the world.
 * @param camera - the camera.
 * @param screen - the rectangle in canvas-area pixels.
 * @param z - its stacking order.
 * @param drawnScale - how large the content is drawn on the screen whatever the zoom: a pinned card keeps the zoom it
 * was pinned at; a maximized card and its shade are at 100%.
 * @returns the placement.
 */
export function screenPlacement(
  camera: Camera,
  screen: { x: number; y: number; w: number; h: number },
  z: number,
  drawnScale: number = ACTUAL_SIZE,
): ScreenPlacement {
  return {
    left: camera.x + screen.x / camera.zoom,
    top: camera.y + screen.y / camera.zoom,
    width: screen.w / drawnScale,
    height: screen.h / drawnScale,
    scale: drawnScale / camera.zoom,
    z,
  }
}

/**
 * The style that draws a placement.
 * @param placement - where and how large, in world and screen terms.
 * @returns the element style.
 */
export function placementStyle(placement: ScreenPlacement) {
  return {
    left: placement.left,
    top: placement.top,
    width: placement.width,
    height: placement.height,
    transform: `scale(${String(placement.scale)})`,
    transformOrigin: '0 0',
    zIndex: placement.z,
  }
}

/** How far a maximized card stays from the canvas area's edges, past the bars (卡片实现规格 7: 四边留 10). */
export const MAXIMIZED_GAP = 10

/**
 * The style that fills the canvas area with a maximized card at 100% (卡片实现规格 7): 10 clear of each edge, and of
 * the bars the shell has buttons on, which it gives as `--oa-bar-top`, `--oa-bar-right`, `--oa-bar-bottom` and
 * `--oa-bar-left` on the window frame. Read in CSS, the card follows a bar that comes or goes without the canvas
 * hearing of it.
 * @param camera - the camera.
 * @param area - the canvas area's size.
 * @param area.width - its width.
 * @param area.height - its height.
 * @param z - its stacking order.
 * @returns the element style.
 */
export function maximizedStyle(camera: Camera, area: { width: number; height: number }, z: number) {
  const zoom = String(camera.zoom)
  const gap = `${String(MAXIMIZED_GAP)}px`
  const across = `var(--oa-bar-left, 0px) - var(--oa-bar-right, 0px) - ${gap} - ${gap}`
  const down = `var(--oa-bar-top, 0px) - var(--oa-bar-bottom, 0px) - ${gap} - ${gap}`
  return {
    left: `calc(${String(camera.x)}px + (var(--oa-bar-left, 0px) + ${gap}) / ${zoom})`,
    top: `calc(${String(camera.y)}px + (var(--oa-bar-top, 0px) + ${gap}) / ${zoom})`,
    width: `calc(${String(area.width)}px - ${across})`,
    height: `calc(${String(area.height)}px - ${down})`,
    transform: `scale(${String(ACTUAL_SIZE / camera.zoom)})`,
    transformOrigin: '0 0',
    zIndex: z,
  }
}
