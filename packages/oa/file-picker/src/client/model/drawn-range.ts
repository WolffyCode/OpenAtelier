/**
 * Which rows and tiles are drawn: those in sight and a few beyond. Their sizes are fixed, so a folder of any size is
 * reckoned from the scroll position alone.
 * @module
 */

/** The height of a row, in pixels. */
export const ROW_HEIGHT = 24
/** The width and height of a tile. */
export const TILE = { width: 100, height: 112 } as const
const ROWS_BEYOND = 8
const TILE_ROWS_BEYOND = 2

/** What of a scroller is in sight. */
export interface Viewport {
  readonly scrollTop: number
  readonly width: number
  readonly height: number
}

/** The items to draw, `[first, end)`, and how high all of them are. */
export interface DrawnRange {
  readonly first: number
  readonly end: number
  readonly height: number
}

function linesDrawn(lines: number, lineHeight: number, beyond: number, { scrollTop, height }: Viewport): DrawnRange {
  const first = Math.floor(scrollTop / lineHeight) - beyond
  const end = Math.ceil((scrollTop + height) / lineHeight) + beyond
  return { first: Math.max(0, Math.min(lines, first)), end: Math.min(lines, end), height: lines * lineHeight }
}

/**
 * The rows to draw.
 * @param count - how many there are.
 * @param viewport - what is in sight.
 * @returns the range.
 */
export function rowsDrawn(count: number, viewport: Viewport): DrawnRange {
  return linesDrawn(count, ROW_HEIGHT, ROWS_BEYOND, viewport)
}

/**
 * How many tiles are beside each other.
 * @param width - the room there is.
 * @returns at least one.
 */
export function tilesAcross(width: number): number {
  return Math.max(1, Math.floor(width / TILE.width))
}

/**
 * The tiles to draw.
 * @param count - how many there are.
 * @param across - how many are beside each other.
 * @param viewport - what is in sight.
 * @returns the range.
 */
export function tilesDrawn(count: number, across: number, viewport: Viewport): DrawnRange {
  const lines = linesDrawn(Math.ceil(count / across), TILE.height, TILE_ROWS_BEYOND, viewport)
  return { first: lines.first * across, end: Math.min(count, lines.end * across), height: lines.height }
}

/**
 * Where to scroll for a line to be in sight.
 * @param line - which line.
 * @param lineHeight - its height.
 * @param viewport - what is in sight.
 * @returns the scroll position, which stays when the whole line is in sight.
 */
export function scrollTopFor(line: number, lineHeight: number, { scrollTop, height }: Viewport): number {
  const top = line * lineHeight
  if (top < scrollTop) return top
  return Math.max(scrollTop, top + lineHeight - height)
}
