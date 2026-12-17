/**
 * Where a card goes when the canvas places it: never over another card, always one gap away. Only a card the user
 * drags can overlap. Ported from OpenAtelier 1.x `client-core/src/layout/placement.ts` (1.20.1-alpha).
 * @module
 */
import { CARD_GAP, CARD_HEAD_HEIGHT, rectsOverlap, type Extent, type Point, type WorldRect } from './world.ts'

/** How far from a right-click point a free spot may be before the card simply goes at the point. */
const NEAR_REACH_PX = 300
const BOTH_SIDES = 2

function grownBy(rect: WorldRect, margin: number): WorldRect {
  return { x: rect.x - margin, y: rect.y - margin, w: rect.w + margin * BOTH_SIDES, h: rect.h + margin * BOTH_SIDES }
}

function blockersOf(rect: WorldRect, others: readonly WorldRect[]): WorldRect[] {
  const padded = grownBy(rect, CARD_GAP)
  return others.filter(other => rectsOverlap(padded, other))
}

/**
 * Whether a spot is free: it overlaps nothing and keeps one gap from every card.
 * @param rect - the spot.
 * @param others - the cards already there.
 * @returns true when free.
 */
export function isClearSpot(rect: WorldRect, others: readonly WorldRect[]): boolean {
  return blockersOf(rect, others).length === 0
}

/**
 * Slide rightwards from `start` until the spot is free, jumping past the blocking cards each time, so cards placed in
 * a row line up.
 * @param start - the first spot tried.
 * @param others - the cards already there.
 * @returns the first free spot to the right.
 */
export function slideRightToClear(start: WorldRect, others: readonly WorldRect[]): WorldRect {
  let candidate = start
  let blockers = blockersOf(candidate, others)
  while (blockers.length > 0) {
    candidate = { ...candidate, x: Math.max(...blockers.map(blocker => blocker.x + blocker.w)) + CARD_GAP }
    blockers = blockersOf(candidate, others)
  }
  return candidate
}

/**
 * To the right of a source card, top edges aligned, one gap away; further right while blocked (spec 4-01).
 * @param size - the new card's size.
 * @param source - the card it opens from.
 * @param others - the cards already there.
 * @returns the new card's rectangle.
 */
export function placeBeside(size: Extent, source: WorldRect, others: readonly WorldRect[]): WorldRect {
  return slideRightToClear({ x: source.x + source.w + CARD_GAP, y: source.y, ...size }, others)
}

/** Candidate left or top edges: the area's own edge and one gap past every card, ascending. */
function candidateEdges(origin: number, others: readonly WorldRect[], axis: 'x' | 'y'): number[] {
  const edges = others.map(other => axis === 'x' ? other.x + other.w + CARD_GAP : other.y + other.h + CARD_GAP)
  return [...new Set([origin, ...edges])].toSorted((first, second) => first - second)
}

function isInside(rect: WorldRect, area: WorldRect): boolean {
  const isWithinX = rect.x >= area.x && rect.x + rect.w <= area.x + area.w
  return isWithinX && rect.y >= area.y && rect.y + rect.h <= area.y + area.h
}

/**
 * A free spot inside the viewport, top to bottom and left to right, one gap from its edges; when none fits, right of
 * the last card in the top row.
 * @param size - the new card's size.
 * @param viewport - the visible world rectangle.
 * @param others - the cards already there.
 * @returns the new card's rectangle.
 */
export function placeInView(size: Extent, viewport: WorldRect, others: readonly WorldRect[]): WorldRect {
  const area = grownBy(viewport, -CARD_GAP)
  const xs = candidateEdges(area.x, others, 'x')
  const ys = candidateEdges(area.y, others, 'y')
  for (const y of ys) {
    for (const x of xs) {
      const rect = { x, y, ...size }
      if (isInside(rect, area) && isClearSpot(rect, others)) return rect
    }
  }
  return slideRightToClear({ x: area.x, y: area.y, ...size }, others)
}

function distanceBetween(first: Point, second: Point): number {
  return Math.hypot(first.x - second.x, first.y - second.y)
}

/**
 * In the middle of the view, over any card there: where search opens a card when no card has the focus (S12 一, 5.1).
 * @param size - the new card's size.
 * @param viewport - the visible world rectangle.
 * @returns the new card's rectangle.
 */
export function placeInViewCentre(size: Extent, viewport: WorldRect): WorldRect {
  return { x: viewport.x + (viewport.w - size.w) / 2, y: viewport.y + (viewport.h - size.h) / 2, ...size }
}

/**
 * A card put down where the user points, as if held by its header: the header's centre on the point, over any card
 * there (卡片实现规格 D1, S10 §4).
 * @param size - the new card's size.
 * @param pointer - the world point.
 * @returns the new card's rectangle.
 */
export function placeHeadAt(size: Extent, pointer: Point): WorldRect {
  return { x: pointer.x - size.w / 2, y: pointer.y - CARD_HEAD_HEIGHT / 2, ...size }
}

/**
 * Top-left at a given point; when taken, the nearest free spot within 300 pixels; when none, at the point
 * anyway (overlapping, as the user chose the spot).
 * @param size - the new card's size.
 * @param at - the world point clicked.
 * @param others - the cards already there.
 * @returns the new card's rectangle.
 */
export function placeNear(size: Extent, at: Point, others: readonly WorldRect[]): WorldRect {
  const atPoint = { x: at.x, y: at.y, ...size }
  if (isClearSpot(atPoint, others)) return atPoint
  const xs = [at.x, ...others.flatMap(other => [other.x + other.w + CARD_GAP, other.x - size.w - CARD_GAP])]
  const ys = [at.y, ...others.flatMap(other => [other.y + other.h + CARD_GAP, other.y - size.h - CARD_GAP])]
  const [nearest] = xs
    .flatMap(x => ys.map(y => ({ x, y, ...size })))
    .filter(rect => distanceBetween(rect, at) <= NEAR_REACH_PX && isClearSpot(rect, others))
    .toSorted((first, second) => distanceBetween(first, at) - distanceBetween(second, at))
  return nearest ?? atPoint
}
