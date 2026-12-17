/**
 * Where a linkage line runs on the screen (S9 三, its `linkPath`): from the source card's right edge, 56 below its top
 * and one step of 18 lower for each further line of that card, to the target's left edge at the same height from its
 * top, as a curve leaving and arriving level; a target that starts left of the source's right edge is reached from
 * below the source to the top of the target instead. The 56 and the 18 are the card's own, in world units, so they
 * shrink with a card zoomed out (and stay as they are on a pinned card); the curve's pull and the arrow are screen
 * pixels, like the line's width, so a line reads the same whatever the zoom.
 * @module
 */
import type { ScreenRect } from '../types.ts'

/** How far below a card's top a line leaves and arrives, in world units: level with a card's first lines. */
const HEAD_OFFSET = 56
/** How much lower each further line of a card leaves, in world units. */
const LINE_STEP = 18
/** The shortest pull of a curve's handles. */
const MIN_BEND = 40
/** The pull of a curve that goes down from the source to a card under it. */
const DOWN_BEND = 40
/** The arrow head: its length along the line and its half width. */
const ARROW_LENGTH = 7
const ARROW_HALF_WIDTH = 4

/** A card as a line meets it: where it is seen, and how many screen pixels one of its world units takes there. */
export interface LineEnd extends ScreenRect {
  readonly zoom: number
}

/** A point on the screen. */
export interface LinePoint {
  readonly x: number
  readonly y: number
}

/** A line as SVG draws it: the curve, the dot it starts at, the arrow head it ends in, and its middle. */
export interface LinkLineShape {
  readonly path: string
  readonly start: LinePoint
  readonly end: LinePoint
  /** The arrow head's three corners, as SVG `points`. */
  readonly arrow: string
  /** Halfway along the curve: where its toolbar goes. */
  readonly middle: LinePoint
}

/** A point of a cubic curve. */
function cubicAt(share: number, p0: LinePoint, p1: LinePoint, p2: LinePoint, p3: LinePoint): LinePoint {
  const rest = 1 - share
  const x = rest ** 3 * p0.x + 3 * rest ** 2 * share * p1.x + 3 * rest * share ** 2 * p2.x + share ** 3 * p3.x
  const y = rest ** 3 * p0.y + 3 * rest ** 2 * share * p1.y + 3 * rest * share ** 2 * p2.y + share ** 3 * p3.y
  return { x, y }
}

/**
 * The line from a source card to a target card.
 * @param from - the source card on the screen, with its zoom.
 * @param to - the target card on the screen, with its zoom.
 * @param slot - which of the source's lines this is, from 0.
 * @returns the shape to draw.
 */
export function linkLineShape(from: LineEnd, to: LineEnd, slot: number): LinkLineShape {
  const isBelow = to.x < from.x + from.w
  if (isBelow) {
    const start = { x: from.x + from.w / 2, y: from.y + from.h }
    const end = { x: to.x + to.w / 2, y: to.y }
    const handles = [{ x: start.x, y: start.y + DOWN_BEND }, { x: end.x, y: end.y - DOWN_BEND }] as const
    const arrow = pointsOf([
      { x: end.x - ARROW_HALF_WIDTH, y: end.y - ARROW_LENGTH }, { x: end.x + ARROW_HALF_WIDTH, y: end.y - ARROW_LENGTH }, end,
    ])
    return { ...curve(start, handles[0], handles[1], end), arrow }
  }
  const start = { x: from.x + from.w, y: from.y + (HEAD_OFFSET + slot * LINE_STEP) * from.zoom }
  const end = { x: to.x, y: to.y + HEAD_OFFSET * to.zoom }
  const bend = Math.max(MIN_BEND, Math.abs(end.x - start.x) / 2)
  const handles = [{ x: start.x + bend, y: start.y }, { x: end.x - bend, y: end.y }] as const
  const arrow = pointsOf([
    { x: end.x - ARROW_LENGTH, y: end.y - ARROW_HALF_WIDTH }, { x: end.x - ARROW_LENGTH, y: end.y + ARROW_HALF_WIDTH }, end,
  ])
  return { ...curve(start, handles[0], handles[1], end), arrow }
}

/** Points as SVG writes them: `x,y x,y …`. */
function pointsOf(points: readonly LinePoint[]): string {
  return points.map(point => `${String(point.x)},${String(point.y)}`).join(' ')
}

function curve(start: LinePoint, first: LinePoint, second: LinePoint, end: LinePoint): Omit<LinkLineShape, 'arrow'> {
  const path = `M${pointsOf([start])} C${pointsOf([first, second, end])}`
  return { path, start, end, middle: cubicAt(0.5, start, first, second, end) }
}
